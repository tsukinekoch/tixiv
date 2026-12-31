//! The local ledger: every work seen, the user's bookmarks, ratings and shelf.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Mutex;

pub struct Store(Mutex<Connection>);

/// Which kind of list the works came from.
#[derive(Clone, Copy, PartialEq)]
pub enum From {
    Feed,
    Search,
    Marks,
}

/// pixiv sends ids as text for normal works and as numbers for removed ones.
pub fn id(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_str()?.parse().ok())
}

impl Store {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open(path)?)
    }

    fn init(c: Connection) -> rusqlite::Result<Self> {
        c.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS works(id INTEGER PRIMARY KEY, kind INTEGER, title TEXT, uid INTEGER, uname TEXT,
               tags TEXT, w INTEGER, h INTEGER, pages INTEGER, ai INTEGER, at TEXT, url TEXT, gone INTEGER DEFAULT 0);
             CREATE TABLE IF NOT EXISTS feed(id INTEGER PRIMARY KEY);
             CREATE TABLE IF NOT EXISTS marks(id INTEGER PRIMARY KEY, bid INTEGER, hidden INTEGER);
             CREATE TABLE IF NOT EXISTS stars(id INTEGER PRIMARY KEY, n INTEGER);
             CREATE TABLE IF NOT EXISTS shelf(id INTEGER PRIMARY KEY, removed INTEGER DEFAULT 0);
             -- Kept apart from shelf, whose shape versions before 0.3 rely on.
             CREATE TABLE IF NOT EXISTS folders(id INTEGER PRIMARY KEY, parent INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS placed(id INTEGER PRIMARY KEY, folder INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
             -- When each row last changed, and which were deleted, so that two computers can be merged row by row later.
             CREATE TABLE IF NOT EXISTS changed(kind TEXT, id INTEGER, at INTEGER, gone INTEGER, PRIMARY KEY(kind,id)) WITHOUT ROWID;",
        )?;
        for t in ["shelf", "placed", "folders", "stars"] {
            for (on, row, gone) in [("INSERT", "new", 0), ("UPDATE", "new", 0), ("DELETE", "old", 1)] {
                c.execute_batch(&format!(
                    "CREATE TRIGGER IF NOT EXISTS {t}_{on} AFTER {on} ON {t} BEGIN
                       -- Not OR REPLACE: the outer statement's conflict rule would override it.
                       DELETE FROM changed WHERE kind='{t}' AND id={row}.id;
                       INSERT INTO changed VALUES('{t}',{row}.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER),{gone}); END;"
                ))?;
            }
        }
        Ok(Self(Mutex::new(c)))
    }

    pub fn get(&self, k: &str) -> Option<String> {
        self.0.lock().unwrap().query_row("SELECT v FROM kv WHERE k=?", [k], |r| r.get(0)).optional().ok().flatten()
    }

    pub fn unset(&self, k: &str) {
        let _ = self.0.lock().unwrap().execute("DELETE FROM kv WHERE k=?", [k]);
    }

    pub fn set(&self, k: &str, v: &str) {
        let _ = self.0.lock().unwrap().execute("INSERT OR REPLACE INTO kv VALUES(?,?)", [k, v]);
    }

    /// Bookmarks and the feed belong to one account. Another account starts clean; works, ratings and the shelf stay.
    pub fn set_user(&self, uid: &str) {
        if self.get("uid").is_some_and(|o| o != uid) {
            let _ = self.0.lock().unwrap().execute_batch(
                "DELETE FROM marks; DELETE FROM feed; DELETE FROM kv WHERE k IN('marks_done','feed_page','feed_end','marks_full_at');",
            );
        }
        self.set("uid", uid);
    }

    /// Saves one listing. Returns the ids that were usable, in order.
    pub fn put(&self, works: &[Value], from: From) -> rusqlite::Result<(Vec<i64>, usize)> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        let (mut ids, mut fresh) = (vec![], 0);
        for w in works {
            let Some(i) = id(&w["id"]) else { continue };
            if w["isAdContainer"].as_bool() == Some(true) {
                continue;
            }
            if w["isMasked"].as_bool() == Some(true) {
                t.execute("INSERT INTO works(id,kind,title,uid,uname,tags,w,h,pages,ai,at,url,gone) VALUES(?,0,'',0,'','[]',1,1,1,0,'','',1)
                           ON CONFLICT(id) DO UPDATE SET gone=1", [i])?;
            } else {
                t.execute(
                    "INSERT INTO works(id,kind,title,uid,uname,tags,w,h,pages,ai,at,url,gone) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,0)
                     ON CONFLICT(id) DO UPDATE SET kind=?2,title=?3,uid=?4,uname=?5,tags=?6,w=?7,h=?8,pages=?9,ai=?10,at=?11,url=?12,gone=0",
                    params![
                        i, w["illustType"].as_i64().unwrap_or(0), w["title"].as_str().unwrap_or(""), id(&w["userId"]).unwrap_or(0),
                        w["userName"].as_str().unwrap_or(""), if w["tags"].is_array() { w["tags"].to_string() } else { "[]".into() },
                        w["width"].as_i64().unwrap_or(1).max(1), w["height"].as_i64().unwrap_or(1).max(1), w["pageCount"].as_i64().unwrap_or(1),
                        w["aiType"].as_i64().unwrap_or(0), w["createDate"].as_str().unwrap_or(""), w["url"].as_str().unwrap_or("")
                    ],
                )?;
            }
            if from == From::Feed {
                fresh += t.execute("INSERT OR IGNORE INTO feed VALUES(?)", [i])?;
            }
            if from != From::Marks {
                // These lists also say whether each work is bookmarked right now.
                match id(&w["bookmarkData"]["id"]) {
                    Some(b) => drop(t.execute("INSERT OR REPLACE INTO marks VALUES(?,?,?)", params![i, b, w["bookmarkData"]["private"].as_bool().unwrap_or(false)])?),
                    None if w.get("bookmarkData").is_some() => drop(t.execute("DELETE FROM marks WHERE id=?", [i])?),
                    None => {}
                }
            }
            ids.push(i);
        }
        t.commit()?;
        Ok((ids, fresh))
    }

    /// Records one page of the bookmark list. Returns the ids and how many were new.
    pub fn put_marks(&self, works: &[Value], hidden: bool) -> rusqlite::Result<(Vec<i64>, usize)> {
        let (ids, _) = self.put(works, From::Marks)?;
        let c = self.0.lock().unwrap();
        let mut fresh = 0;
        for w in works {
            if let (Some(i), Some(b)) = (id(&w["id"]), id(&w["bookmarkData"]["id"])) {
                let had: Option<i64> = c.query_row("SELECT bid FROM marks WHERE id=?", [i], |r| r.get(0)).optional()?;
                fresh += (had != Some(b)) as usize;
                c.execute("INSERT OR REPLACE INTO marks VALUES(?,?,?)", params![i, b, hidden])?;
            }
        }
        Ok((ids, fresh))
    }

    pub fn mark_count(&self, hidden: bool) -> i64 {
        self.0.lock().unwrap().query_row("SELECT count(*) FROM marks WHERE hidden=?", [hidden], |r| r.get(0)).unwrap_or(0)
    }

    /// After a complete pass, drops bookmarks that pixiv no longer lists.
    pub fn keep_marks(&self, hidden: bool, seen: &std::collections::HashSet<i64>) -> rusqlite::Result<()> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        let old: Vec<i64> = t.prepare("SELECT id FROM marks WHERE hidden=?")?.query_map([hidden], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for i in old.iter().filter(|i| !seen.contains(i)) {
            t.execute("DELETE FROM marks WHERE id=?", [i])?;
        }
        t.commit()
    }

    pub fn mark(&self, i: i64, bid: Option<i64>, hidden: bool) {
        let c = self.0.lock().unwrap();
        let _ = match bid {
            Some(b) => c.execute("INSERT OR REPLACE INTO marks VALUES(?,?,?)", params![i, b, hidden]),
            None => c.execute("DELETE FROM marks WHERE id=?", [i]),
        };
    }

    pub fn bid(&self, i: i64) -> Option<i64> {
        self.0.lock().unwrap().query_row("SELECT bid FROM marks WHERE id=?", [i], |r| r.get(0)).optional().ok().flatten()
    }

    pub fn star(&self, i: i64, n: i64) {
        let _ = self.0.lock().unwrap().execute("INSERT OR REPLACE INTO stars VALUES(?,?)", [i, n.clamp(0, 5)]);
    }

    /// Automatic additions never bring back a work the user took off the shelf.
    /// `folder` 0 is the top of the shelf. None leaves a work where it was before.
    pub fn shelve(&self, ids: &[i64], by_hand: bool, folder: Option<i64>) -> rusqlite::Result<()> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        for i in ids {
            t.execute(if by_hand { "INSERT OR REPLACE INTO shelf VALUES(?,0)" } else { "INSERT OR IGNORE INTO shelf VALUES(?,0)" }, [i])?;
            if let Some(f) = folder {
                t.execute("INSERT OR REPLACE INTO placed SELECT ?1,?2 WHERE ?2=0 OR EXISTS(SELECT 1 FROM folders WHERE id=?2)", [*i, f])?;
            }
        }
        t.commit()
    }

    pub fn unshelve(&self, ids: &[i64]) -> rusqlite::Result<()> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        for i in ids {
            t.execute("INSERT OR REPLACE INTO shelf VALUES(?,1)", [i])?;
        }
        t.commit()
    }

    /// Takes back an automatic addition. Unlike `unshelve` it leaves no trace, so the work can be added again later.
    pub fn undo_shelve(&self, ids: &[i64]) -> rusqlite::Result<()> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        for i in ids {
            t.execute("DELETE FROM shelf WHERE id=?", [i])?;
            t.execute("DELETE FROM placed WHERE id=?", [i])?;
        }
        t.commit()
    }

    /// Makes a folder, or renames and moves an existing one. Giving an unused id brings a deleted folder back.
    pub fn folder(&self, id: Option<i64>, parent: i64, name: &str) -> rusqlite::Result<Option<i64>> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        let mut up = parent;
        // Walking up from the new parent must reach the top without meeting the folder itself.
        while up != 0 {
            if Some(up) == id {
                return Ok(None);
            }
            match t.query_row("SELECT parent FROM folders WHERE id=?", [up], |r| r.get(0)).optional()? {
                Some(p) => up = p,
                None => return Ok(None),
            }
        }
        match id {
            Some(i) => t.execute("INSERT INTO folders VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET parent=?2,name=?3", params![i, parent, name])?,
            // Random, so that folders made on two computers never share an id. Below 2^53 for the page's sake.
            None => t.execute("INSERT INTO folders VALUES(abs(random()%9007199254740991)+1,?,?)", params![parent, name])?,
        };
        let i = id.unwrap_or_else(|| t.last_insert_rowid());
        t.commit()?;
        Ok(Some(i))
    }

    /// Deletes a folder only. What was inside moves up one level.
    pub fn drop_folder(&self, id: i64) -> rusqlite::Result<()> {
        let mut c = self.0.lock().unwrap();
        let t = c.transaction()?;
        if let Some(p) = t.query_row("SELECT parent FROM folders WHERE id=?", [id], |r| r.get::<_, i64>(0)).optional()? {
            t.execute("UPDATE placed SET folder=? WHERE folder=?", [p, id])?;
            t.execute("UPDATE folders SET parent=? WHERE parent=?", [p, id])?;
            t.execute("DELETE FROM folders WHERE id=?", [id])?;
        }
        t.commit()
    }

    pub fn folders(&self) -> rusqlite::Result<Value> {
        let c = self.0.lock().unwrap();
        let mut q = c.prepare("SELECT id,parent,name FROM folders")?;
        let r = q.query_map([], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "up": r.get::<_, i64>(1)?, "n": r.get::<_, String>(2)? })))?;
        Ok(Value::Array(r.collect::<Result<_, _>>()?))
    }

    pub fn dump(&self) -> rusqlite::Result<Value> {
        self.rows(None)
    }

    pub fn some(&self, ids: &[i64]) -> rusqlite::Result<Value> {
        self.rows(Some(json!(ids).to_string()))
    }

    fn rows(&self, only: Option<String>) -> rusqlite::Result<Value> {
        let c = self.0.lock().unwrap();
        let mut q = c.prepare(
            "SELECT w.id,kind,title,uid,uname,tags,w,h,pages,ai,at,url,gone,f.id IS NOT NULL,m.bid,IFNULL(s.n,0),b.removed,IFNULL(p.folder,0),IFNULL(m.hidden,0)
             FROM works w LEFT JOIN feed f ON f.id=w.id LEFT JOIN marks m ON m.id=w.id LEFT JOIN stars s ON s.id=w.id LEFT JOIN shelf b ON b.id=w.id LEFT JOIN placed p ON p.id=w.id
             WHERE ?1 IS NULL OR w.id IN (SELECT value FROM json_each(?1))
             ORDER BY w.id DESC",
        )?;
        let rows = q.query_map([only], |r| {
            let tags: String = r.get(5)?;
            Ok(json!({
                "id": r.get::<_, i64>(0)?, "k": r.get::<_, i64>(1)?, "t": r.get::<_, String>(2)?, "uid": r.get::<_, i64>(3)?, "u": r.get::<_, String>(4)?,
                "tags": serde_json::from_str::<Value>(&tags).unwrap_or(json!([])), "w": r.get::<_, i64>(6)?, "h": r.get::<_, i64>(7)?,
                "n": r.get::<_, i64>(8)?, "ai": r.get::<_, i64>(9)?, "at": r.get::<_, String>(10)?, "url": r.get::<_, String>(11)?,
                "gone": r.get::<_, bool>(12)?, "feed": r.get::<_, bool>(13)?, "bid": r.get::<_, Option<i64>>(14)?, "star": r.get::<_, i64>(15)?,
                "shelf": r.get::<_, Option<i64>>(16)?, "dir": r.get::<_, i64>(17)?, "hid": r.get::<_, bool>(18)?
            }))
        })?;
        Ok(Value::Array(rows.collect::<Result<_, _>>()?))
    }

    pub fn newest(&self) -> i64 {
        self.0.lock().unwrap().query_row("SELECT IFNULL(max(id),0) FROM feed", [], |r| r.get(0)).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn w(i: i64, bm: Value) -> Value {
        json!({"id": i.to_string(), "title": "t", "userId": "9", "userName": "u", "tags": ["a"], "width": 10, "height": 20, "pageCount": 1, "illustType": 0, "aiType": 1, "createDate": "2026-12-30T00:00:00+09:00", "url": "x", "bookmarkData": bm})
    }
    fn s() -> Store {
        Store::init(Connection::open_in_memory().unwrap()).unwrap()
    }
    #[test]
    fn removed_work_keeps_what_was_known() {
        let s = s();
        s.put_marks(&[w(1, json!({"id": "50", "private": false}))], false).unwrap();
        s.put_marks(&[json!({"id": 1, "isMasked": true, "title": "-----", "bookmarkData": {"id": "50", "private": false}})], false).unwrap();
        let d = s.dump().unwrap();
        assert_eq!((d[0]["t"].as_str(), d[0]["gone"].as_bool(), d[0]["bid"].as_i64()), (Some("t"), Some(true), Some(50)));
    }
    #[test]
    fn feed_follows_bookmarks_made_elsewhere() {
        let s = s();
        assert_eq!(s.put(&[w(1, json!({"id": "7", "private": true}))], From::Feed).unwrap().1, 1);
        assert_eq!(s.bid(1), Some(7));
        assert_eq!(s.put(&[w(1, Value::Null)], From::Feed).unwrap().1, 0);
        assert_eq!(s.bid(1), None);
    }
    #[test]
    fn shelf_respects_removal_and_account_change() {
        let s = s();
        s.put(&[w(1, Value::Null)], From::Feed).unwrap();
        s.shelve(&[1], false, None).unwrap();
        s.unshelve(&[1]).unwrap();
        s.shelve(&[1], false, None).unwrap();
        assert_eq!(s.dump().unwrap()[0]["shelf"], 1);
        s.shelve(&[1], true, None).unwrap();
        assert_eq!(s.dump().unwrap()[0]["shelf"], 0);
        s.undo_shelve(&[1]).unwrap();
        assert!(s.dump().unwrap()[0]["shelf"].is_null());
        s.shelve(&[1], false, None).unwrap();
        assert_eq!(s.dump().unwrap()[0]["shelf"], 0);
        s.set_user("1");
        s.mark(1, Some(3), false);
        s.star(1, 4);
        s.set_user("2");
        let d = s.dump().unwrap();
        assert!(d[0]["bid"].is_null() && d[0]["feed"] == false && d[0]["star"] == 4);
    }
    #[test]
    fn search_results_stay_out_of_the_feed() {
        let s = s();
        s.put(&[w(1, json!({"id": "7"})), w(2, Value::Null)], From::Search).unwrap();
        assert_eq!((s.newest(), s.bid(1)), (0, Some(7)));
        let d = s.some(&[2]).unwrap();
        assert_eq!((d.as_array().unwrap().len(), d[0]["id"].as_i64(), d[0]["feed"].as_bool()), (1, Some(2), Some(false)));
    }
    #[test]
    fn folders_nest_move_and_go_without_losing_works() {
        let s = s();
        s.put(&[w(1, Value::Null), w(2, Value::Null)], From::Feed).unwrap();
        let a = s.folder(None, 0, "a").unwrap().unwrap();
        let b = s.folder(None, a, "b").unwrap().unwrap();
        let c = s.folder(None, b, "c").unwrap().unwrap();
        assert_eq!(s.folder(Some(a), c, "a").unwrap(), None);
        assert_eq!(s.folder(Some(a), a, "a").unwrap(), None);
        assert_eq!(s.folder(None, 999, "x").unwrap(), None);
        s.shelve(&[1, 2], true, Some(b)).unwrap();
        s.shelve(&[2], true, Some(999)).unwrap();
        let dirs = |s: &Store| s.dump().unwrap().as_array().unwrap().iter().map(|w| w["dir"].as_i64().unwrap()).collect::<Vec<_>>();
        assert_eq!(dirs(&s), [b, b]);
        s.drop_folder(b).unwrap();
        assert_eq!(dirs(&s), [a, a]);
        assert_eq!(s.folders().unwrap().as_array().unwrap().iter().find(|f| f["id"] == c).unwrap()["up"], a);
        assert_eq!(s.folder(Some(b), a, "b").unwrap(), Some(b));
        assert_ne!(s.folder(None, 0, "new").unwrap(), Some(b));
    }
    #[test]
    fn older_versions_can_still_write_and_changes_are_noted() {
        let s = s();
        s.0.lock().unwrap().execute("INSERT OR REPLACE INTO shelf VALUES(5,0)", []).unwrap();
        let f = s.folder(None, 0, "a").unwrap().unwrap();
        s.folder(Some(f), 0, "b").unwrap();
        s.folder(Some(f), 0, "c").unwrap();
        s.drop_folder(f).unwrap();
        let c = s.0.lock().unwrap();
        let get = |k: &str, i: i64| c.query_row("SELECT gone,at FROM changed WHERE kind=? AND id=?", params![k, i], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).unwrap();
        assert_eq!((get("shelf", 5).0, get("folders", f).0), (0, 1));
        assert!(get("shelf", 5).1 > 1_700_000_000_000);
    }
    #[test]
    fn full_pass_drops_only_its_own_side() {
        let s = s();
        s.put_marks(&[w(1, json!({"id": "1"})), w(2, json!({"id": "2"}))], false).unwrap();
        s.put_marks(&[w(3, json!({"id": "3"}))], true).unwrap();
        s.keep_marks(false, &[2].into()).unwrap();
        assert_eq!((s.bid(1), s.bid(2), s.bid(3)), (None, Some(2), Some(3)));
    }
}

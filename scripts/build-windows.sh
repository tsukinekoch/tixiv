#!/usr/bin/env bash
# Builds the single Tixiv.exe on Linux, for when GitHub's Windows machines are not available.
# The WebView2 loader is carried inside the exe and its import is resolved on first use, after main() has unpacked it.
set -euo pipefail
cd "$(dirname "$0")/../src-tauri"
T=x86_64-pc-windows-gnu B="$PWD/target/one-file"
mkdir -p "$B/bin"
SRC=$(cargo metadata --format-version=1 --locked --filter-platform $T | python3 -c 'import json,sys,os; print(next(os.path.dirname(p["manifest_path"]) for p in json.load(sys.stdin)["packages"] if p["name"]=="webview2-com-sys"))')
cp "$SRC/x64/WebView2Loader.dll" "$B/"
cat > "$B/loader.def" <<'D'
LIBRARY WebView2Loader.dll
EXPORTS
CompareBrowserVersions
CreateCoreWebView2Environment
CreateCoreWebView2EnvironmentWithOptions
GetAvailableCoreWebView2BrowserVersionString
GetAvailableCoreWebView2BrowserVersionStringWithOptions
D
(cd "$B" && x86_64-w64-mingw32-dlltool -d loader.def -y libtixiv_loader.a)
# rustc picks its flags from the linker's name, so the wrapper keeps the usual one.
cat > "$B/bin/x86_64-w64-mingw32-gcc" <<L
#!/usr/bin/env bash
a=()
for x in "\$@"; do if [ "\$x" = -lWebView2Loader.dll ]; then a+=("$B/libtixiv_loader.a" -ldelayimp -lkernel32); else a+=("\$x"); fi; done
exec /usr/bin/x86_64-w64-mingw32-gcc "\${a[@]}"
L
chmod +x "$B/bin/x86_64-w64-mingw32-gcc"
TIXIV_LOADER="$B/WebView2Loader.dll" CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="$B/bin/x86_64-w64-mingw32-gcc" cargo build --locked --release --features custom-protocol --target $T
cp target/$T/release/tixiv.exe "$B/Tixiv.exe"
if x86_64-w64-mingw32-objdump -p "$B/Tixiv.exe" | grep -i "DLL Name: WebView2Loader"; then echo "The loader is still an ordinary import"; exit 1; fi
echo "$B/Tixiv.exe"

# Sourced by the other scripts: Node 22 or newer, rustup's Rust ahead of Homebrew's (rustup reads
# rust-toolchain.toml; Homebrew's Rust is too old and can't build for iOS), and Xcode even while the
# command-line tools are the selected developer folder.
if [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt 22 ] && [ -x /opt/homebrew/opt/node/bin/node ]; then
  export PATH="/opt/homebrew/opt/node/bin:$PATH"
fi
export PATH="$HOME/.cargo/bin:$PATH"
if ! xcode-select -p 2>/dev/null | grep -q '\.app/'; then
  if [ -d /Applications/Xcode.app ]; then
    export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  else
    echo "Xcode isn't installed. Get it from the App Store first (TESTING.md, part 1)." >&2
    exit 1
  fi
fi
echo "Node $(node -v), $(rustc --version), $(xcodebuild -version | head -1)"

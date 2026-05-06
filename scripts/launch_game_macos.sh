#!/usr/bin/env bash
set -euo pipefail

launch_mode="Steam"
exe_path=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --launch-mode)
      launch_mode="$2"
      shift 2
      ;;
    --exe-path)
      exe_path="$2"
      shift 2
      ;;
    --help|-h)
      cat <<'EOF'
Usage:
  ./scripts/launch_game_macos.sh
  ./scripts/launch_game_macos.sh --launch-mode Exe --exe-path "/path/to/Slay the Spire 2.app"

Steam mode launches steam://rungameid/2868840, which is the recommended STS2 path.
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

case "$launch_mode" in
  Steam|steam)
    open "steam://rungameid/2868840"
    ;;
  Exe|exe)
    if [[ -z "$exe_path" ]]; then
      echo "--exe-path is required when --launch-mode Exe is used." >&2
      exit 2
    fi
    open "$exe_path"
    ;;
  *)
    echo "--launch-mode must be Steam or Exe." >&2
    exit 2
    ;;
esac

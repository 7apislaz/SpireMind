#!/usr/bin/env bash
set -euo pipefail

project_path="src/SpireMindMod/SpireMindMod.csproj"
configuration="Release"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project|-p)
      project_path="$2"
      shift 2
      ;;
    --configuration|-c)
      configuration="$2"
      shift 2
      ;;
    --help|-h)
      cat <<'EOF'
Usage:
  ./scripts/build_mod.sh [--project src/SpireMindMod/SpireMindMod.csproj] [--configuration Release]

Builds the SpireMind C# mod on macOS/Linux. Run scripts/spiremind_setup.js first
so SpireMind.Local.props points at the local STS2 assemblies.
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
resolved_project_path="$repo_root/$project_path"
export DOTNET_CLI_HOME="${DOTNET_CLI_HOME:-$repo_root/.dotnet-cli-home}"
export DOTNET_SKIP_FIRST_TIME_EXPERIENCE="${DOTNET_SKIP_FIRST_TIME_EXPERIENCE:-1}"
mkdir -p "$DOTNET_CLI_HOME"

dotnet_cmd="${DOTNET_CMD:-}"
if [[ -z "$dotnet_cmd" ]]; then
  if command -v dotnet >/dev/null 2>&1; then
    dotnet_cmd="dotnet"
  elif [[ -x "/opt/homebrew/opt/dotnet@8/libexec/dotnet" ]]; then
    dotnet_cmd="/opt/homebrew/opt/dotnet@8/libexec/dotnet"
    export DOTNET_ROOT="/opt/homebrew/opt/dotnet@8/libexec"
  elif [[ -x "/usr/local/opt/dotnet@8/libexec/dotnet" ]]; then
    dotnet_cmd="/usr/local/opt/dotnet@8/libexec/dotnet"
    export DOTNET_ROOT="/usr/local/opt/dotnet@8/libexec"
  fi
fi

if [[ -z "$dotnet_cmd" ]]; then
  echo "dotnet was not found. Install .NET SDK 8 first: brew install dotnet@8" >&2
  exit 127
fi

echo "[SpireMind] Build started: $resolved_project_path"
echo "[SpireMind] R1 project builds as net8.0 for local verification."
"$dotnet_cmd" build "$resolved_project_path" -c "$configuration"
echo "[SpireMind] Build finished."

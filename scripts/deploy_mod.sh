#!/usr/bin/env bash
set -euo pipefail

project_path="src/SpireMindMod/SpireMindMod.csproj"
configuration="Release"
setup_config_path=""
mods_dir=""
pck_path=""
also_deploy_app_data=0
mac_app_bundle=""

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
    --setup-config)
      setup_config_path="$2"
      shift 2
      ;;
    --mods-dir)
      mods_dir="$2"
      shift 2
      ;;
    --mac-app-bundle)
      mac_app_bundle="$2"
      shift 2
      ;;
    --pck-path)
      pck_path="$2"
      shift 2
      ;;
    --also-deploy-app-data)
      also_deploy_app_data=1
      shift
      ;;
    --help|-h)
      cat <<'EOF'
Usage:
  ./scripts/deploy_mod.sh [--mods-dir "/path/to/SlayTheSpire2.app/Contents/MacOS/mods"]

Builds the mod and copies SpireMind.dll/SpireMind.json into the STS2 mods folder.
If --mods-dir is omitted, config/local_setup.local.json is used.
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
project_dir="$(cd "$(dirname "$resolved_project_path")" && pwd)"

if [[ -z "$setup_config_path" ]]; then
  setup_config_path="$repo_root/config/local_setup.local.json"
elif [[ "$setup_config_path" != /* ]]; then
  setup_config_path="$repo_root/$setup_config_path"
fi

if [[ -z "$mods_dir" && -f "$setup_config_path" ]]; then
  mods_dir="$(node -e 'const fs=require("fs"); const cfg=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(String((cfg.sts2 && (cfg.sts2.mods_dir || cfg.sts2.modsDir)) || ""));' "$setup_config_path")"
  mac_app_bundle="$(node -e 'const fs=require("fs"); const cfg=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(String((cfg.sts2 && cfg.sts2.exe_path) || ""));' "$setup_config_path")"
fi

if [[ -z "$mods_dir" && -f "$project_dir/SpireMind.Local.props" ]]; then
  mods_dir="$(node -e 'const fs=require("fs"); const text=fs.readFileSync(process.argv[1],"utf8"); const match=text.match(/<Sts2ModsDir>([\s\S]*?)<\/Sts2ModsDir>/); process.stdout.write(match ? match[1].trim() : "");' "$project_dir/SpireMind.Local.props")"
fi

if [[ -z "$mods_dir" ]]; then
  echo "Mods dir is required. Run node scripts/spiremind_setup.js, pass --mods-dir, or set Sts2ModsDir in SpireMind.Local.props." >&2
  exit 2
fi

if [[ "$(uname -s)" == "Darwin" && "$mods_dir" != *".app/Contents/MacOS/mods"* ]]; then
  if [[ -n "$mac_app_bundle" && "$mac_app_bundle" == *.app && -d "$mac_app_bundle/Contents/MacOS" ]]; then
    echo "[SpireMind] macOS detected. Using app-bundle mods folder instead of outer game folder."
    mods_dir="$mac_app_bundle/Contents/MacOS/mods"
  else
    candidate_app="$(find "$(dirname "$mods_dir")" -maxdepth 1 -name '*.app' -type d 2>/dev/null | head -n 1 || true)"
    if [[ -n "$candidate_app" && -d "$candidate_app/Contents/MacOS" ]]; then
      echo "[SpireMind] macOS detected. Using app-bundle mods folder instead of outer game folder."
      mods_dir="$candidate_app/Contents/MacOS/mods"
    fi
  fi
fi

"$repo_root/scripts/build_mod.sh" --project "$project_path" --configuration "$configuration"

target_framework="$(node -e 'const fs=require("fs"); const text=fs.readFileSync(process.argv[1],"utf8"); const match=text.match(/<TargetFramework>(.*?)<\/TargetFramework>/); if (!match) process.exit(1); process.stdout.write(match[1].trim());' "$resolved_project_path")"
output_dir="$project_dir/bin/$configuration/$target_framework"
deploy_dir="$mods_dir/SpireMind"

mkdir -p "$deploy_dir"
cp -f "$output_dir/SpireMind.dll" "$deploy_dir/"
cp -f "$output_dir/SpireMind.json" "$deploy_dir/"

if [[ "$also_deploy_app_data" -eq 1 ]]; then
  app_data_deploy_dir="$HOME/Library/Application Support/SlayTheSpire2/SpireMind"
  mkdir -p "$app_data_deploy_dir"
  cp -f "$output_dir/SpireMind.dll" "$app_data_deploy_dir/"
  cp -f "$output_dir/SpireMind.json" "$app_data_deploy_dir/"
  if [[ -f "$output_dir/SpireMind.deps.json" ]]; then
    cp -f "$output_dir/SpireMind.deps.json" "$app_data_deploy_dir/"
  fi
  echo "[SpireMind] AppData deploy finished: $app_data_deploy_dir"
fi

if [[ -n "$pck_path" ]]; then
  cp -f "$pck_path" "$deploy_dir/SpireMind.pck"
fi

echo "[SpireMind] Deploy finished: $deploy_dir"
if [[ -z "$pck_path" ]]; then
  echo "[SpireMind] SpireMind.pck was not copied. Pass --pck-path if the loader requires a Godot pack."
fi

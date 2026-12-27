#!/usr/bin/env bash
# Starts a real offline-mode vanilla server for the build's end-to-end checks.
#   scripts/test-server.sh <minecraft version> <folder>
set -euo pipefail
version=$1
dir=$2
mkdir -p "$dir"
cd "$dir"
manifest=$(curl -fsSL https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)
url=$(echo "$manifest" | python3 -c "import sys,json; print(next(v['url'] for v in json.load(sys.stdin)['versions'] if v['id']=='$version'))")
jar=$(curl -fsSL "$url" | python3 -c "import sys,json; print(json.load(sys.stdin)['downloads']['server']['url'])")
curl -fsSL -o server.jar "$jar"
echo "eula=true" > eula.txt
printf '%s\n' online-mode=false level-type=minecraft:flat spawn-protection=0 view-distance=4 simulation-distance=4 enforce-secure-profile=false server-port=25565 > server.properties
nohup java -Xmx1G -jar server.jar nogui > server.log 2>&1 &
for _ in $(seq 1 120); do
  if grep -q 'Done (' server.log; then echo "server $version is up"; exit 0; fi
  sleep 2
done
cat server.log
exit 1

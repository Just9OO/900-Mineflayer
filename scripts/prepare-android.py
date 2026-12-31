#!/usr/bin/env python3
"""Fills the Android project with everything the APK needs besides Java:

  * the engine and its npm packages        -> app/src/main/assets/engine.zip
  * the interface                          -> app/src/main/assets/ui/
  * Node.js for each processor type        -> app/src/<flavor>/jniLibs/<abi>/libnode.so
  * Node's shared libraries                -> app/src/<flavor>/assets/rt-<abi>.zip

Node comes from the official Termux package repository, which builds it for Android 7 (API 24) and newer.
Needs: python3, npm, dpkg-deb, readelf.
"""
import hashlib
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'android' / 'app' / 'src'
REPO = 'https://packages-cf.termux.dev/apt/termux-main'
PREFIX = Path('data/data/com.termux/files/usr')
ABIS = {'arm64': ('arm64-v8a', 'aarch64'), 'arm32': ('armeabi-v7a', 'arm'), 'x64': ('x86_64', 'x86_64')}
# libraries every Android has; anything else Node needs must come from the packages
SYSTEM_LIBS = {'libc.so', 'libm.so', 'libdl.so', 'liblog.so', 'libz.so', 'libandroid.so'}


def fetch(url):
    request = urllib.request.Request(url, headers={'User-Agent': '900-mineflayer-build'})
    with urllib.request.urlopen(request, timeout=300) as response:
        return response.read()


def package_index(arch):
    text = fetch(f'{REPO}/dists/stable/main/binary-{arch}/Packages').decode()
    index = {}
    for block in text.split('\n\n'):
        fields = dict(line.split(': ', 1) for line in block.splitlines() if ': ' in line and not line.startswith(' '))
        if 'Package' in fields:
            index[fields['Package']] = fields
    return index


def dependencies(index, name):
    todo, found = [name], []
    while todo:
        current = todo.pop()
        if current in found or current not in index:
            continue
        found.append(current)
        for group in index[current].get('Depends', '').split(','):
            first = group.split('|')[0].split('(')[0].strip()
            if first:
                todo.append(first)
    return found


def needed(binary):
    out = subprocess.run(['readelf', '-d', str(binary)], check=True, capture_output=True, text=True).stdout
    return [line.split('[', 1)[1].rstrip(']') for line in out.splitlines() if '(NEEDED)' in line]


def ca_bundle(work):
    # Node's TLS code falls back to the system's own trust store in a Termux-built binary like this one,
    # and a normal Android app has no such store at all (Termux's is private to Termux's own package, at
    # a path that only exists if Termux itself is installed) - every HTTPS request the engine makes (to
    # Firebase, Google and GitHub) would otherwise fail with "unable to get local issuer certificate".
    # Termux's own ca-certificates package ships the individual trusted certificates (not yet combined
    # into one file - that normally happens in a postinst script we aren't running), so this combines
    # them into the one PEM bundle SSL_CERT_FILE points Engine.java's launched process at.
    name = 'ca-certificates'
    index = None
    for arch in ('all', 'aarch64', 'arm', 'x86_64'):
        try:
            candidate = package_index(arch)
        except Exception:
            continue
        if name in candidate:
            index = candidate
            break
    if index is None:
        raise SystemExit(f'{name} is not in the Termux package index (checked all, aarch64, arm, x86_64)')
    data = fetch(f"{REPO}/{index[name]['Filename']}")
    if hashlib.sha256(data).hexdigest() != index[name]['SHA256']:
        raise SystemExit(f'checksum mismatch for {name}')
    deb = work / f'{name}.deb'
    deb.write_bytes(data)
    tree = work / 'ca-certificates'
    subprocess.run(['dpkg-deb', '-x', str(deb), str(tree)], check=True)
    # the package may ship individual certificates (various extensions across distros) or - since it's
    # Termux, which can't run a postinst trigger like update-ca-certificates either - already combined
    # into one bundle; either shape is turned into the same single cacert.pem
    combined = next((f for f in tree.rglob('*') if f.is_file() and f.name in ('cert.pem', 'ca-bundle.pem', 'ca-certificates.crt')), None)
    certs = [combined] if combined else sorted(f for ext in ('*.crt', '*.pem', '*.cer') for f in tree.rglob(ext))
    if not certs:
        print('ca-certificates package contents:')
        for f in sorted(tree.rglob('*')):
            if f.is_file():
                print(' ', f.relative_to(tree))
        raise SystemExit(f'no certificates found in the {name} package (see file listing above)')
    assets = APP / 'main' / 'assets'
    assets.mkdir(parents=True, exist_ok=True)
    with open(assets / 'cacert.pem', 'wb') as out:
        for cert in certs:
            out.write(cert.read_bytes())
            out.write(b'\n')
    print(f'cacert.pem: from {", ".join(sorted(c.name for c in certs)) if combined else f"{len(certs)} certificates"}')


def node_runtime(flavor, abi, arch, work):
    index = package_index(arch)
    node = 'nodejs-lts' if 'nodejs-lts' in index else 'nodejs'
    version = index[node]['Version']
    if int(version.split('.')[0]) < 22:
        node, version = 'nodejs', index['nodejs']['Version']
    print(f'{abi}: Node {version} ({node})')

    tree = work / arch
    tree.mkdir()
    for name in dependencies(index, node):
        if name.startswith('npm'):
            continue
        data = fetch(f"{REPO}/{index[name]['Filename']}")
        if hashlib.sha256(data).hexdigest() != index[name]['SHA256']:
            raise SystemExit(f'checksum mismatch for {name}')
        deb = work / f'{arch}-{name}.deb'
        deb.write_bytes(data)
        subprocess.run(['dpkg-deb', '-x', str(deb), str(tree)], check=True)

    usr = tree / PREFIX
    binary = usr / 'bin' / 'node'
    libs, todo = {}, needed(binary)
    while todo:
        soname = todo.pop()
        if soname in libs:
            continue
        path = usr / 'lib' / soname
        if path.exists():
            libs[soname] = path.resolve()
            todo += needed(libs[soname])
        elif soname not in SYSTEM_LIBS:
            raise SystemExit(f'{abi}: {soname} is needed but no package provides it')

    jni = APP / flavor / 'jniLibs' / abi
    assets = APP / flavor / 'assets'
    jni.mkdir(parents=True, exist_ok=True)
    assets.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(binary.resolve(), jni / 'libnode.so')
    with zipfile.ZipFile(assets / f'rt-{abi}.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for soname, path in sorted(libs.items()):
            out.write(path, soname)
    print(f'{abi}: libraries {", ".join(sorted(libs))}')


def obfuscate(path, target):
    # a CI-only build step (see build.yml); without the package installed the app still works, just as plain code
    try:
        subprocess.run(['node', str(ROOT / 'scripts' / 'obfuscate.js'), str(path), target], cwd=ROOT, check=True)
    except subprocess.CalledProcessError:
        print(f'javascript-obfuscator is not installed, leaving {path} as plain code')


def engine_bundle(work):
    stage = work / 'engine'
    stage.mkdir()
    shutil.copytree(ROOT / 'src', stage / 'src')
    shutil.copy(ROOT / 'package.json', stage / 'package.json')
    subprocess.run(['npm', 'install', '--omit=dev', '--no-audit', '--no-fund', '--ignore-scripts'], cwd=stage, check=True)
    obfuscate(stage / 'src', 'node')
    # Bedrock data is most of minecraft-data and is never loaded: this client is Java Edition only
    # bedrock/common stays: minecraft-data reads it as soon as it loads
    for folder in (stage / 'node_modules' / 'minecraft-data' / 'minecraft-data' / 'data' / 'bedrock').glob('[0-9]*'):
        shutil.rmtree(folder)
    assets = APP / 'main' / 'assets'
    assets.mkdir(parents=True, exist_ok=True)
    skip = ('.md', '.ts', '.map', '.markdown')
    with zipfile.ZipFile(assets / 'engine.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path in sorted(stage.rglob('*')):
            if path.is_file() and not path.is_symlink() and not path.name.endswith(skip) and '.bin' not in path.parts:
                out.write(path, path.relative_to(stage).as_posix())
    shutil.rmtree(assets / 'ui', ignore_errors=True)
    shutil.copytree(ROOT / 'ui', assets / 'ui')
    # not obfuscated: these files share plain top-level functions across <script> tags (core.js, pages.js,
    # app.js all rely on each other's globals), and obfuscating each independently hides them from the rest


def main():
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        engine_bundle(work)
        ca_bundle(work)
        for flavor, (abi, arch) in ABIS.items():
            node_runtime(flavor, abi, arch, work)


if __name__ == '__main__':
    main()

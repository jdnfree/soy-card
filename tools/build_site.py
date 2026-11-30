#!/usr/bin/env python3
"""Build the deployable site into ./build.

The repository keeps readable sources under web/. The published branch only
gets this build: minified JS and CSS, no source maps, no unused sample JPGs,
no test harness, no 33^3 master LUTs.
"""
import os, shutil, subprocess, sys, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'web')
BUILD = os.path.join(ROOT, 'build')
ESBUILD = os.path.expanduser('/workspace/.local/bin/esbuild')


def run(*args):
    r = subprocess.run(args, capture_output=True)
    if r.returncode:
        sys.exit(r.stderr.decode('utf-8', 'replace') or r.stdout.decode('utf-8', 'replace'))
    return r.stdout.decode('utf-8', 'replace')


def main():
    if os.path.isdir(BUILD):
        shutil.rmtree(BUILD)
    shutil.copytree(WEB, BUILD)

    # JS: minify, strip comments and console, no source map.
    for name in ('i18n.js', 'lut-renderer.js', 'app.js'):
        src = os.path.join(BUILD, 'js', name)
        out = run(ESBUILD, src, '--minify', '--target=safari14', '--drop:console',
                  '--legal-comments=none', '--charset=utf8')
        open(src, 'w').write(out)
    # CSS: minify too.
    css = os.path.join(BUILD, 'css', 'studio.css')
    out = run(ESBUILD, css, '--minify', '--target=safari14', '--legal-comments=none', '--loader:.css=css')
    open(css, 'w').write(out)

    # Drop files that have no place in the published tree.
    for junk in ('frame.html',):
        p = os.path.join(BUILD, junk)
        if os.path.exists(p):
            os.remove(p)
    for f in os.listdir(os.path.join(BUILD, 'samples')):
        if f.endswith('.jpg'):
            os.remove(os.path.join(BUILD, 'samples', f))
    for f in os.listdir(os.path.join(BUILD, 'thumbs')):
        if f.endswith('.jpg') or f == '_scene.jpg':
            os.remove(os.path.join(BUILD, 'thumbs', f))
    open(os.path.join(BUILD, '.nojekyll'), 'w').write('')

    total = 0
    for base, _, files in os.walk(BUILD):
        for f in files:
            total += os.path.getsize(os.path.join(base, f))
    js = sum(os.path.getsize(os.path.join(BUILD, 'js', f)) for f in os.listdir(os.path.join(BUILD, 'js')))
    print('build ok · total %.0f KB · js %.0f KB' % (total / 1024, js / 1024))


if __name__ == '__main__':
    main()

import sys
from pathlib import Path

import tree_sitter_swift
from tree_sitter import Language, Parser

lang = Language(tree_sitter_swift.language())
parser = Parser(lang)

roots = sys.argv[1:] or ["work/dark-moody-camera/ios"]
files = sorted(Path(roots[0]).rglob("*.swift")) if Path(roots[0]).is_dir() else [Path(roots[0])]
bad = 0
for path in files:
    src = path.read_bytes()
    tree = parser.parse(src)
    problems = []

    def walk(node):
        if node.type == "ERROR" or node.is_missing:
            problems.append(node)
        for child in node.children:
            walk(child)

    walk(tree.root_node)
    if problems:
        bad += 1
        print(f"\n{path}")
        for node in problems:
            line = node.start_point.row + 1
            text = src[node.start_byte:node.end_byte].decode("utf-8", "replace")
            text = " ".join(text.split())[:120]
            kind = "MISSING" if node.is_missing else "ERROR"
            print(f"  line {line}: {kind} {node.type!r} -> {text!r}")
    else:
        print(f"ok   {path}")
print(f"\n{len(files)} files, {bad} with problems")

"""Choose native smoke-test runners. Unknown diffs always get both platforms."""
import json
import os
import re
import subprocess

NATIVE = (
    'render-core/', 'agent_runtime/', 'integrations/neko-studio-renderer/',
    'web/audio-engine/', 'web/render-*', 'web/package*.json', 'tools/render_backend.py',
    'Dockerfile*', '.dockerignore', 'pyproject.toml', 'uv.lock', 'tests/container_smoke.py',
    '.github/workflows/studio.yml', 'ops/ci_platforms.py', '*.rs', '*.swift', '*.wasm',
)


def matrix(event, base, head, ref):
    dual = True
    if (event in ('push', 'pull_request') and not ref.startswith('refs/tags/')
            and re.fullmatch('[0-9a-f]{40}', base) and base != '0' * 40):
        # PR checkout is the synthetic merge commit. Compare it with the PR base.
        # No rename detection: moving engine code out of scope also counts.
        result = subprocess.run(['git', 'diff', '--quiet', '--no-renames',
                                 base, head, '--', *NATIVE])
        dual = result.returncode != 0
    include = [dict(arch='amd64', runner='ubuntu-24.04')]
    if dual:
        include.append(dict(arch='arm64', runner='ubuntu-24.04-arm'))
    return dict(include=include)


if __name__ == '__main__':
    result = matrix(os.environ['GITHUB_EVENT_NAME'], os.getenv('BASE_SHA', ''),
                    'HEAD', os.environ['GITHUB_REF'])
    print('matrix=' + json.dumps(result, separators=(',', ':')))

import unittest
from unittest.mock import patch
from ops.ci_platforms import matrix, NATIVE


class Platforms(unittest.TestCase):
    def arches(self, event='push', base='a' * 40, ref='refs/heads/main'):
        return [x['arch'] for x in matrix(event, base, 'HEAD', ref)['include']]

    @patch('ops.ci_platforms.subprocess.run')
    def test_normal_change(self, run):
        run.return_value.returncode = 0
        for event in ['push', 'pull_request']:
            self.assertEqual(self.arches(event), ['amd64'])
        self.assertIn('--no-renames', run.call_args.args[0])
        for path in ['render-core/', 'web/audio-engine/', 'Dockerfile*', 'agent_runtime/']:
            self.assertIn(path, NATIVE)

    @patch('ops.ci_platforms.subprocess.run')
    def test_engine_change_or_unavailable_history(self, run):
        for code in (1, 128):
            run.return_value.returncode = code
            self.assertEqual(self.arches(), ['amd64', 'arm64'])

    @patch('ops.ci_platforms.subprocess.run')
    def test_release_and_unknown_base(self, run):
        for opts in [dict(event='workflow_dispatch'), dict(ref='refs/tags/v1.2'),
                     dict(base=''), dict(base='0' * 40), dict(base='--help')]:
            self.assertEqual(self.arches(**opts), ['amd64', 'arm64'])
        run.assert_not_called()

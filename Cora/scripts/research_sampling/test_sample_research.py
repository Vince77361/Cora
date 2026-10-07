import unittest
import csv
import subprocess
import sys
import tempfile
from pathlib import Path
from sample_research import draw


def accounts():
    return [dict(platform='youtube', account_id=f'a{i}', eligible='yes',
                 scope_version='v1', frame_id='f1', theme='education',
                 size_stratum='small' if i < 10 else 'large') for i in range(20)]


def posts():
    return [dict(platform='youtube', account_id='a1', eligible='yes', scope_version='v1',
                 post_id=f'p{i:02d}', period='2026-01' if i < 10 else '2026-02',
                 format='short', published_at=f'2026-0{1 if i < 10 else 2}-{i % 10 + 1:02d}T00:00:00Z')
            for i in range(20)]


class SamplingTests(unittest.TestCase):
    def test_account_strata_reserves_and_probability(self):
        result = draw(accounts(), 'accounts', 'seed', per_cell=2)
        self.assertEqual(sum(r['sample_role'] == 'primary' for r in result), 4)
        self.assertEqual(sum(r['sample_role'] == 'reserve' for r in result), 16)
        self.assertTrue(all(r['planned_probability'] == .2 for r in result))

    def test_input_order_does_not_change_account_draw(self):
        self.assertEqual(draw(accounts(), 'accounts', 'seed'), draw(accounts()[::-1], 'accounts', 'seed'))

    def test_post_counts_probability_and_complete_order(self):
        result = draw(posts()[::-1], 'posts', 'seed')
        self.assertEqual(sum(r['sample_role'] == 'deep' for r in result), 12)
        self.assertEqual([r['full_index_order'] for r in result], list(range(1, 21)))
        self.assertTrue(all(r['planned_probability'] == .6 for r in result))

    def test_outcome_does_not_change_selection(self):
        source = posts()
        first = {r['post_id']: r['sample_role'] for r in draw(source, 'posts', 'seed')}
        for i, row in enumerate(source):
            row['views'] = 99999999 - i
        second = {r['post_id']: r['sample_role'] for r in draw(source, 'posts', 'seed')}
        self.assertEqual(first, second)

    def test_small_cells_and_excluded_rows_preserved(self):
        source = posts()[:1] + [dict(posts()[1], eligible='no')] + [dict(posts()[2], eligible='pending')]
        result = draw(source, 'posts', 'seed')
        self.assertEqual(len(result), 3)
        self.assertEqual(result[0]['planned_probability'], 1)
        self.assertEqual([r['sample_role'] for r in result], ['deep', 'ineligible', 'pending'])

    def test_invalid_probability_duplicate_and_version_rejected(self):
        for fraction in [0, 1.1, float('nan')]:
            with self.assertRaises(ValueError):
                draw(posts(), 'posts', 'seed', fraction=fraction)
        with self.assertRaises(ValueError):
            draw(accounts() + accounts()[:1], 'accounts', 'seed')
        with self.assertRaises(ValueError):
            draw([posts()[0], dict(posts()[1], scope_version='v2')], 'posts', 'seed')

    def test_naive_datetime_or_wrong_utc_month_rejected(self):
        with self.assertRaises(ValueError):
            draw([dict(posts()[0], published_at='2026-01-01T00:00:00')], 'posts', 'seed')
        with self.assertRaises(ValueError):
            draw([dict(posts()[0], published_at='2026-02-01T00:00:00Z')], 'posts', 'seed')

    def test_post_draw_input_order_invariance(self):
        self.assertEqual(draw(posts(), 'posts', 'seed'), draw(posts()[::-1], 'posts', 'seed'))

    def test_cli_writes_all_rows_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as folder:
            source, target = Path(folder) / 'source.csv', Path(folder) / 'draw.csv'
            rows = posts()
            with source.open('w', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows(rows)
            command = [sys.executable, str(Path(__file__).with_name('sample_research.py')),
                       'posts', '--input', str(source), '--output', str(target), '--seed', 'seed']
            self.assertEqual(subprocess.run(command, capture_output=True).returncode, 0)
            with target.open(encoding='utf-8-sig', newline='') as stream:
                self.assertEqual(len(list(csv.DictReader(stream))), 20)
            original = target.read_bytes()
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
            self.assertEqual(target.read_bytes(), original)

    def test_cli_refuses_empty_template_and_produces_no_output(self):
        with tempfile.TemporaryDirectory() as folder:
            source, target = Path(folder) / 'source.csv', Path(folder) / 'draw.csv'
            source.write_text('platform,account_id,eligible,scope_version\n')
            command = [sys.executable, str(Path(__file__).with_name('sample_research.py')),
                       'posts', '--input', str(source), '--output', str(target), '--seed', 'seed']
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
            self.assertFalse(target.exists())


if __name__ == '__main__':
    unittest.main()

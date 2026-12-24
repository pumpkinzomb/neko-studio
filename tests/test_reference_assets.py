import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

from PIL import Image
from agents.reference_image_selector import select_pairs_by_indices
from interfaces import Camera, CharacterInScene, ShotDescription, ImageOutput
from pipelines.reference_assets import shot_assets
from pipelines.script2video_pipeline import Script2VideoPipeline


class WholeSheetTests(unittest.IsolatedAsyncioTestCase):
    async def test_condition_frame_not_video(self):
        with tempfile.TemporaryDirectory() as root:
            image, video = MagicMock(), MagicMock()
            image.generate_single_image = AsyncMock(return_value=ImageOutput(
                'pil', 'png', Image.new('RGB', (160, 90))))
            video.generate_single_video = AsyncMock(return_value=MagicMock())
            pipe = Script2VideoPipeline(MagicMock(), image, video, root, num_image_candidates=1)
            actor = CharacterInScene(idx=0, identifier_in_scene='Mira', is_visible=True, static_features='red')
            pipe.character_portrait_events[0] = asyncio.Event()
            registry = await pipe.generate_character_portraits([actor], None, 'ink')
            image.generate_single_image.assert_awaited_once()
            sheet = registry['Mira']['turnaround']['path']
            self.assertTrue(Path(sheet).is_file())
            shot = ShotDescription(idx=0, cam_idx=0, is_last=True, visual_desc='room', audio_desc='quiet',
                variation_type='small', variation_reason='still', ff_desc='wide', lf_desc='wide',
                motion_desc='zoom', ff_vis_char_idxs=[0], reference_assets=[
                    dict(kind='prop', asset_id='box', design='red'),
                    dict(kind='background', asset_id='room', design='blue'),
                ])
            pipe.frame_assets = await shot_assets(image, root, [shot], 'ink')
            self.assertEqual(pipe.frame_assets, await shot_assets(image, root, [shot], 'ink'))
            self.assertEqual(image.generate_single_image.await_count, 3)
            calls = image.generate_single_image.await_args_list
            self.assertIn('turnaround', calls[1].kwargs['prompt'])
            self.assertIn('continuous', calls[2].kwargs['prompt'])
            folder = Path(root) / 'shots/0'
            folder.mkdir(parents=True)
            pipe.frame_events[0] = {'first_frame': asyncio.Event()}

            async def pick(available_image_path_and_text_pairs, frame_description):
                return dict(reference_image_path_and_text_pairs=select_pairs_by_indices(
                    available_image_path_and_text_pairs, []), text_prompt=frame_description)

            pipe.reference_image_selector.select_reference_images_and_generate_prompt = pick
            await pipe.generate_frames_for_single_camera(Camera(idx=0, active_shot_idxs=[0]), [shot], [actor], registry, [])
            refs = image.generate_single_image.await_args.kwargs['reference_image_paths']
            self.assertCountEqual(refs, [sheet] + [p for p, _ in pipe.frame_assets[0, 'first_frame']])
            await pipe.generate_video_for_single_shot(shot)
            self.assertEqual(video.generate_single_video.await_args.kwargs['reference_image_paths'],
                             [str(folder / 'first_frame.png')])

"""Whisper language handling shared by offline transcription and benchmarks."""
import re


def language_code(value):
    if value == 'auto':
        return None
    if not re.fullmatch('[a-z]{2,3}', value):
        raise ValueError('Expected auto or a Whisper language code')
    from faster_whisper.tokenizer import _LANGUAGE_CODES
    if value not in _LANGUAGE_CODES:
        raise ValueError('Unsupported Whisper language')
    return value

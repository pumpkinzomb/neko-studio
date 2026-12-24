"""ffmpeg/ffprobe input options for files a creator uploaded.

The name says .mp4 but ffmpeg goes by content: a playlist or manifest (HLS, DASH, concat) saved as
.mp4 makes it open whatever other paths the text lists, other accounts' media included. Only
self-contained media formats are accepted.
"""

FORMATS = 'mov,matroska,webm,avi,mpegts,mp3,wav,aac,ogg,flac,image2,png_pipe,jpeg_pipe,webp_pipe,gif'
SAFE_INPUT = ('-protocol_whitelist', 'file,pipe', '-format_whitelist', FORMATS)

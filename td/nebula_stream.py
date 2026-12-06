"""
Universe in Hand - stream the nebula to the web page.

Every EVERY_N frames, null_stream (960x540) is encoded to JPEG in memory and
written atomically to renders/td_frame.jpg. app.py serves that file to the
browser as an MJPEG stream (/api/td/stream).
"""
import os

EVERY_N = 4            # 60 fps / 4 = ~15 fps on the web page
QUALITY = 0.85


def _paths():
	folder = os.path.join(project.folder, 'renders')
	return os.path.join(folder, 'td_frame.jpg'), os.path.join(folder, 'td_frame.tmp')


def onFrameEnd(frame):
	if frame % EVERY_N:
		return
	data = op('null_stream').saveByteArray('.jpg', quality=QUALITY)
	final, tmp = _paths()
	try:
		with open(tmp, 'wb') as f:
			f.write(data)
		os.replace(tmp, final)     # atomic: the server never reads a half-written frame
	except OSError:
		pass                       # the server may be reading the file right now; skip this frame
	return

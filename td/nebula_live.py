"""
Universe in Hand - live hands from the web page.

Used as the callbacks DAT of the Web Server DAT `ws_live` (port 9980).
The page opens a WebSocket and sends JSON text messages:
  {"t":"h","h":[[x,y,pose,charge], ...]}   hands, every frame, in TD screen space
  {"t":"p","i":index,"u":0..1,"v":vel}      string i was plucked at u along it
  {"t":"n","x":x,"y":y,"v":strength}         a charged fist opened: supernova
exec_live calls onFrameStart() every frame, which eases the hands and writes
everything into the uniforms of glsl_nebula_top (uHand0/1, uRip0..7).
"""
import json

NRIP = 8            # event slots in the shader (uRip0..uRip7)
EASE = 0.35         # hand smoothing per frame (1 = no smoothing)
TIMEOUT = 0.5       # seconds without hand data → hands fade out

hands = [[0.0, 0.0, 0.0, 0.0], [0.0, 0.0, 0.0, 0.0]]     # eased values sent to the shader
target = [[0.0, 0.0, 0.0, 0.0], [0.0, 0.0, 0.0, 0.0]]    # latest values from the page
rips = [[0.0, 0.0, -100.0, 0.0] for _ in range(NRIP)]
state = {'next': 0, 'seen': -100.0, 'idx': None}


def _uniforms():
	"""Map uniform name -> vector index on glsl_nebula_top (found once)."""
	if state['idx'] is None:
		glsl = op('glsl_nebula_top')
		idx = {}
		for i in range(64):
			name = getattr(glsl.par, 'vec%dname' % i, None)
			if name is None:
				break
			idx[name.eval()] = i
		state['idx'] = idx
	return state['idx']


def _set(glsl, name, v):
	i = _uniforms().get(name)
	if i is None:
		return
	for c, val in zip('xyzw', v):
		getattr(glsl.par, 'vec%dvalue%s' % (i, c)).val = val


def _event(slot_values):
	rips[state['next'] % NRIP] = slot_values
	state['next'] += 1


def onWebSocketReceiveText(webServerDAT, client, data):
	try:
		m = json.loads(data)
	except ValueError:
		return
	now = absTime.seconds
	t = m.get('t')
	if t == 'h':
		state['seen'] = now
		hs = m.get('h', [])
		for k in range(2):
			if k < len(hs):
				x, y, pose, charge = (float(v) for v in hs[k][:4])
				if target[k][2] == 0.0:                 # hand just appeared: jump, don't glide in
					hands[k][0], hands[k][1] = x, y
				target[k] = [x, y, pose, charge]
			else:
				target[k] = [target[k][0], target[k][1], 0.0, 0.0]
	elif t == 'p':
		_event([float(m.get('i', 0)), float(m.get('u', 0.5)), now, max(0.05, float(m.get('v', 0.5)))])
	elif t == 'n':
		_event([float(m.get('x', 0)), float(m.get('y', 0)), now, -max(0.05, float(m.get('v', 1.0)))])
	return


def onFrameStart(frame):
	glsl = op('glsl_nebula_top')
	_set(glsl, 'uNow', [absTime.seconds])        # same clock as the event start times
	if absTime.seconds - state['seen'] > TIMEOUT:
		for k in range(2):
			target[k][2] = 0.0
	for k in range(2):
		h, g = hands[k], target[k]
		h[0] += (g[0] - h[0]) * EASE
		h[1] += (g[1] - h[1]) * EASE
		h[2] = g[2]
		h[3] += (g[3] - h[3]) * 0.5
		_set(glsl, 'uHand%d' % k, h)
	for k in range(NRIP):
		_set(glsl, 'uRip%d' % k, rips[k])
	return


# ---- other Web Server DAT callbacks ----

def onHTTPRequest(webServerDAT, request, response):
	response['statusCode'] = 200
	response['statusReason'] = 'OK'
	response['data'] = 'Universe in Hand live link: open a WebSocket here.'
	return response


def onWebSocketOpen(webServerDAT, client, uri):
	print('Nebula live: page connected', client)
	return


def onWebSocketClose(webServerDAT, client):
	print('Nebula live: page disconnected', client)
	return


def onWebSocketReceiveBinary(webServerDAT, client, data):
	return


def onWebSocketReceivePing(webServerDAT, client, data):
	webServerDAT.webSocketSendPong(client, data=data)
	return


def onWebSocketReceivePong(webServerDAT, client, data):
	return


def onServerStart(webServerDAT):
	return


def onServerStop(webServerDAT):
	return

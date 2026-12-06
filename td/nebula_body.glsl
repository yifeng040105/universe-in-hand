// Universe in Hand - volumetric-looking nebula (body).
// nebula_builder.py prepends NSEG/NSTAR/NSKY and the SEG/SCOL/STAR/SKY arrays.
// Screen space: height = 1, origin at the centre, y up.

uniform float uTime;     // drifting time (speed CHOP)
uniform vec4 uParams;    // x = nebula glow, y = star size
// live input from the web page (set by nebula_live.py every frame; all zero = no effect)
uniform float uNow;      // absTime.seconds: clock for the events below
uniform vec4 uHand0;     // xy = position, z = pose (0 none, 1 open, 2 pinch, 3 fist, 4 other), w = fist charge 0..1
uniform vec4 uHand1;
uniform vec4 uRip0; uniform vec4 uRip1; uniform vec4 uRip2; uniform vec4 uRip3;   // events, z = start time:
uniform vec4 uRip4; uniform vec4 uRip5; uniform vec4 uRip6; uniform vec4 uRip7;   //  w > 0 pluck (x = string, y = u, w = velocity)
                                                                                   //  w < 0 supernova (xy = position, -w = strength)

out vec4 fragColor;

float hash(vec3 p) {
	p = fract(p * 0.3183099 + 0.1);
	p *= 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
	vec3 i = floor(x), f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
	               mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
	           mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
	               mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float fbm(vec3 p) {
	float a = 0.5, s = 0.0;
	for (int i = 0; i < 6; i++) {
		s += a * noise(p);
		p = p * 2.03 + vec3(1.7, 9.2, 3.1);
		a *= 0.5;
	}
	return s;
}

float segDist(vec2 p, vec2 a, vec2 b, out float t) {
	vec2 pa = p - a, ba = b - a;
	t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
	return length(pa - ba * t);
}

// a charging fist pulls the gas in and swirls it (returned as a displacement)
vec2 handMove(vec2 p, vec4 h) {
	if (h.z < 2.5 || h.z > 3.5) return vec2(0.0);
	vec2 d = p - h.xy;
	float g = exp(-dot(d, d) / 0.045);
	return (-d * 0.6 + vec2(-d.y, d.x) * 0.9) * g * (0.35 + 0.65 * h.w);
}

// the hand itself: a soft cursor, and a protostar that heats up while a fist charges
vec3 handLight(vec2 p, vec4 h) {
	if (h.z < 0.5) return vec3(0.0);
	float d2 = dot(p - h.xy, p - h.xy);
	vec3 c = vec3(0.55, 0.75, 1.0) * (exp(-d2 / 0.0005) * 0.3 + exp(-d2 / 0.02) * 0.05);
	if (h.z > 2.5 && h.z < 3.5) {
		float k = h.w;
		c += mix(vec3(1.0, 0.45, 0.15), vec3(1.0, 0.95, 0.85), k)
		     * (exp(-d2 / (0.0003 + 0.0015 * k)) * (0.5 + 2.5 * k) + exp(-d2 / 0.03) * 0.3 * k);
	}
	return c;
}

void main() {
	vec2 res = uTDOutputInfo.res.zw;
	vec2 p = (vUV.st - 0.5) * vec2(res.x / res.y, 1.0);
	float T = uTime;
	float glow = uParams.x;
	float starSize = uParams.y;

	// domain warp: makes the clouds curl and drift instead of looking like blobs
	vec3 q = vec3(p * 2.5, T * 0.04);
	vec2 warp = vec2(fbm(q), fbm(q + vec3(5.2, 1.3, 2.7))) - 0.5;
	vec2 pw = p + warp * 0.16;

	vec4 R[8] = vec4[8](uRip0, uRip1, uRip2, uRip3, uRip4, uRip5, uRip6, uRip7);
	vec4 H0 = uHand0, H1 = uHand1;

	// hands and shock waves push the gas around (sample from where the gas came from)
	vec2 move = handMove(pw, H0) + handMove(pw, H1);
	vec3 novaCol = vec3(0.0);
	for (int k = 0; k < 8; k++) {
		vec4 r = R[k];
		float age = uNow - r.z;
		if (r.w == 0.0 || age < 0.0 || age > 5.0) continue;
		vec2 c;
		if (r.w > 0.0) {
			int si = int(r.x + 0.5);
			if (si >= NSEG) continue;
			c = mix(SEG[si].xy, SEG[si].zw, r.y);
		} else {
			c = r.xy;
		}
		vec2 d = pw - c;
		float rd = length(d);
		float front = r.w > 0.0 ? age * 0.32 : 0.04 + age * 0.45;
		float shell = exp(-(rd - front) * (rd - front) / (r.w > 0.0 ? 0.004 : 0.0008 + 0.003 * age));
		move += d / (rd + 1e-4) * shell * (r.w > 0.0 ? 0.025 * r.w : 0.07 * -r.w) * exp(-age * 0.8);
		if (r.w < 0.0) {
			// supernova: a hot, ragged shell that cools from white to violet, and a fading core
			float s = -r.w;
			float rag = fbm(vec3(d * 9.0, r.z + age * 0.3));
			rag = 2.2 * rag * rag;                     // ragged, filamentary shell
			vec3 hot = mix(vec3(1.0, 0.92, 0.8), vec3(0.55, 0.35, 1.0), clamp(age * 0.45, 0.0, 1.0));
			novaCol += s * (hot * shell * rag * 1.6 * exp(-age * 0.7)
			              + vec3(1.0, 0.85, 0.6) * exp(-rd * rd / 0.002) * exp(-age * 1.8) * 3.0);
		}
	}
	pw -= move;

	// deep-space background + cold, faint dust so the coloured clouds stand out
	vec3 col = vec3(0.003, 0.004, 0.012);
	float dust = fbm(vec3(p * 1.4, 7.0 + T * 0.01));
	col += vec3(0.015, 0.02, 0.045) * smoothstep(0.5, 0.85, dust);

	// dark lanes: carve contrast through the clouds
	float lanes = smoothstep(0.42, 0.62, fbm(vec3(pw * 5.0, 3.0 + T * 0.02)));

	vec3 neb = vec3(0.0);
	vec3 lines = vec3(0.0);
	for (int i = 0; i < NSEG; i++) {
		float t;
		float d = segDist(pw, SEG[i].xy, SEG[i].zw, t);
		float n = fbm(vec3(pw * 4.0 + float(i) * 7.31, T * 0.06));
		float w = 0.07 + 0.07 * n;                       // cloud thickness varies along the string
		float shape = exp(-d * d / (w * w));
		float wisp = smoothstep(0.45, 0.70, n);           // turn smooth noise into wisps
		float dens = shape * (0.08 + 1.5 * wisp);
		// slightly hotter core where the cloud is densest
		vec3 c = mix(SCOL[i], vec3(1.0), 0.12 * smoothstep(0.7, 1.3, dens));
		neb += c * dens;

		// plucks: a bright wave runs out along the cloud from where the finger crossed the string
		float hit = 0.0;
		for (int k = 0; k < 8; k++) {
			vec4 r = R[k];
			float age = uNow - r.z;
			if (r.w <= 0.0 || int(r.x + 0.5) != i || age < 0.0 || age > 4.0) continue;
			float rd = length(pw - mix(SEG[i].xy, SEG[i].zw, r.y));
			float ring = exp(-(rd - age * 0.32) * (rd - age * 0.32) / 0.0025) * exp(-age * 1.1);
			float flash = exp(-rd * rd / 0.012) * exp(-age * 3.5);
			neb += SCOL[i] * r.w * (ring * (0.3 + 1.7 * wisp) * (0.25 + shape) * 1.5 + flash * 1.5);
			hit += r.w * exp(-age * 2.5);
		}

		// the string itself (undistorted position so it stays straight)
		float ds = segDist(p, SEG[i].xy, SEG[i].zw, t);
		lines += SCOL[i] * (exp(-ds * ds / 0.0000045) * 1.2 + exp(-ds * ds / 0.00012) * 0.25) * (1.0 + 4.0 * hit);
	}
	neb *= mix(1.0, 0.3, lanes);
	// soft-saturate overlapping clouds so crossings keep their colour instead of going white
	neb = 1.6 * (1.0 - exp(-neb * 0.9));
	col += neb * 1.1 * glow;
	col += lines;
	col += novaCol;
	col += handLight(p, H0) + handLight(p, H1);

	// faint field stars from the NASA image
	for (int i = 0; i < NSKY; i++) {
		float d = length(p - SKY[i].xy);
		float r = 0.0026 * starSize * (0.6 + SKY[i].z);
		col += vec3(0.75, 0.85, 1.0) * (exp(-d * d / (r * r)) * 0.8);
	}

	// constellation stars: sharp core + soft halo + twinkle
	for (int i = 0; i < NSTAR; i++) {
		float d = length(p - STAR[i].xy);
		float b = STAR[i].z;
		float r = (0.004 + 0.006 * b) * starSize;
		float tw = 0.85 + 0.15 * sin(T * 2.0 + float(i) * 1.7);
		col += vec3(1.0, 0.96, 0.88) * (exp(-d * d / (r * r)) * 2.5 + r * r / (d * d + r * r) * 0.35) * tw;
	}

	// filmic-ish tone map; bloom_glow adds the halo afterwards
	col = 1.0 - exp(-col * 1.3);
	col = pow(col, vec3(0.9));
	fragColor = TDOutputSwizzle(vec4(col, 1.0));
}

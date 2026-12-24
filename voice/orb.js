'use strict';
// The orb: polished metal in a rippled field with faceted wire rings, after the Orbital Stillness print.
// Drawn by the phone's graphics chip at the screen's own resolution, so there is no picture to blur or download.
const Orb = (() => {
  const FRAG = `#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform vec2 size; uniform float t, level, think, ask, zoom, spin; uniform vec3 metal, wire;
const float TAU = 6.2831853;
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// the room the metal reflects: a large soft window, a strip light, a dark floor
vec3 room(vec3 r){
  float up = r.y * .5 + .5;
  vec3 c = mix(vec3(.05, .04, .035), vec3(.40, .37, .34), smoothstep(.25, 1., up));
  c += vec3(1.9, 1.8, 1.65) * smoothstep(.62, .06, length(vec2(r.x + .46, (r.y - .60) * 1.25)));   // window
  c += vec3(.42, .46, .52) * smoothstep(.75, .1, length(vec2(r.x - .95, (r.y - .05) * .7)));         // cool light from the right
  c += vec3(.62, .46, .26) * smoothstep(.42, .0, abs(r.y + .50)) * (.55 + .45 * r.x);                // warm floor bounce
  c *= 1. - .5 * smoothstep(.10, .0, abs(r.y + .06)) * smoothstep(1., .2, abs(r.x));                 // horizon
  return c;
}
float ripple(float d){
  float calm = cos(d * 44. - t * .9) * .0038;
  float voice = cos(d * 40. - t * 9.) * .0085 * level;
  return (calm + voice) * smoothstep(1., .5, d) * smoothstep(.2, .34, d);
}
float facet(vec2 p, float n, float turn){   // distance to the edge of a many-sided ring
  float a = atan(p.y, p.x) + turn, s = TAU / n;
  return cos(floor(.5 + a / s) * s - a) * length(p);
}
void main(){
  vec2 p = (gl_FragCoord.xy * 2. - size) / min(size.x, size.y);
  p *= zoom;
  float px = 2. * zoom / min(size.x, size.y), d = length(p);
  float R = .30 + .012 * sin(t * .8) + .035 * level;
  vec3 light = normalize(vec3(-.45, .65, .62));
  // the field
  float e = .004, h = ripple(d), slope = (ripple(d + e) - ripple(d - e)) / (2. * e);
  vec2 dir = d > .0001 ? p / d : vec2(0.);
  vec3 n = normalize(vec3(-dir * slope * 3.2, 1.));
  float lit = dot(n, light) - light.z;
  vec3 col = vec3(.043, .129, .227) * (1. + clamp(lit, -.42, .8) * 1.25) + wire * max(lit, 0.) * .12;
  col += metal * exp(-max(d - R, 0.) * 7.5) * (.10 + .22 * level + .10 * ask);              // warm light on the field
  vec2 sh = p - vec2(.05, -.08);
  col *= 1. - .55 * smoothstep(R * 1.38, R * .85, length(sh));                               // contact shadow
  float alpha = smoothstep(1., .55, d);
  // four wire rings
  for (int i = 0; i < 4; i++) {
    float k = float(i), side = mod(k, 2.) * 2. - 1.;
    float rad = .43 + k * .125 + level * (.018 + k * .012) + think * .012 * sin(t * 3. - k * 1.3);
    float turn = k * .37 + spin * side * (1. - k * .14);
    float f = facet(p, 9. + k, turn), off = f - rad;
    float w = .0062 + .0022 * ask, aa = max(px * 1.1, .0007);
    float shadow = facet(p - vec2(.012, -.017), 9. + k, turn) - rad;
    float keep = 1. - .20 * k;
    col *= 1. - .42 * keep * smoothstep(w * 3.4, 0., abs(shadow));
    float on = smoothstep(w + aa, w - aa, abs(off));
    float a = atan(p.y, p.x), s = TAU / (9. + k), edge = floor(.5 + (a + turn) / s) * s - turn;
    float round_ = clamp(off / w, -1., 1.);
    vec3 wn = normalize(vec3(vec2(cos(edge), sin(edge)) * round_, sqrt(max(1. - round_ * round_, .02))));
    vec3 shine = room(reflect(vec3(0., 0., -1.), wn));
    float run = pow(.5 + .5 * cos(a - t * (1.6 + .3 * k) * side), 14.) * think;                // light running round while it thinks
    vec3 wc = wire * (.40 + shine * .85 + run * 1.7 + ask * (.45 + .35 * sin(t * 2.6)));
    col = mix(col, wc, on * keep);
    alpha = max(alpha, on * keep * smoothstep(1.02, .9, d));
  }
  // the sphere
  if (d < R + px * 2.) {
    vec2 q = p / R; float z = sqrt(max(1. - dot(q, q), 0.));
    vec3 N = normalize(vec3(q, z));
    float wob = level * .07; N = normalize(N + wob * vec3(sin(q.y * 9. + t * 7.), cos(q.x * 8. - t * 6.), 0.));
    vec3 r = reflect(vec3(0., 0., -1.), N);
    float rim = pow(1. - z, 3.);
    vec3 s = metal * (room(r) * 1.12 + .10 + .20 * max(dot(N, light), 0.));
    s += vec3(1., .96, .88) * pow(max(dot(r, light), 0.), 90.) * 1.1;
    s += wire * rim * .30 * (.6 + .4 * q.y);
    s *= 1. - .30 * smoothstep(.1, -1., q.y);
    float m = smoothstep(R + px, R - px, d);
    col = mix(col, s, m); alpha = max(alpha, m);
  }
  float top = max(col.r, max(col.g, col.b)); col = mix(col, vec3(top), clamp((top - .85) * .55, 0., .6)); col /= 1. + max(top - .92, 0.);  // bright light goes pale, as it does on real metal
  col += (hash(gl_FragCoord.xy) - .5) / 255.;                                                // stops banding on large dark areas
  gl_FragColor = vec4(col * alpha, alpha);
}`;
  const GOLD = { metal: [.93, .68, .27], wire: [.96, .76, .38] }, AQUA = { metal: [.50, .80, .82], wire: [.66, .90, .88] };
  const still = matchMedia('(prefers-reduced-motion:reduce)');
  const now = { level: 0, think: 0, ask: 0, zoom: 1, metal: GOLD.metal.slice(), wire: GOLD.wire.slice() };
  let gl, place = {}, read = () => ({}), canvas, clock = 0, spin = 0, last = 0, sharp = 1, slow = 0, drawn = 0, raf = 0;

  function build() {
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
    if (!gl || !gl.getExtension('OES_standard_derivatives')) return false;
    const program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('orb', gl.getShaderInfoLog(s)); return false; }
      gl.attachShader(program, s);
    }
    gl.linkProgram(program); if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, 'a'); gl.vertexAttribPointer(gl.getAttribLocation(program, 'a'), 2, gl.FLOAT, false, 0, 0);
    place = {}; for (const n of ['size', 't', 'level', 'think', 'ask', 'zoom', 'spin', 'metal', 'wire']) place[n] = gl.getUniformLocation(program, n);
    return true;
  }
  function fit() {
    const side = Math.min(1600, Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 3) * sharp));
    if (side && canvas.width !== side) { canvas.width = canvas.height = side; gl.viewport(0, 0, side, side); }
  }
  function frame(time) {
    raf = requestAnimationFrame(frame);
    const want = read(), active = want.level > .02 || want.think || want.ask || now.level > .02;
    if (time - drawn < (still.matches ? 250 : active ? 14 : 30)) return;   // idles at half speed to save the battery
    const step = Math.min(.1, (time - last) / 1000 || 0); last = drawn = time;
    if (active && !still.matches) { slow += step > .034 ? 1 : slow > 0 ? -1 : 0; if (slow > 24 && sharp > .5) { sharp *= .8; slow = 0; } }
    const ease = still.matches ? 1 : 1 - Math.exp(-step * 9), quick = still.matches ? 1 : 1 - Math.exp(-step * (want.level > now.level ? 26 : 8));
    now.level += ((want.level || 0) - now.level) * quick;
    for (const k of ['think', 'ask']) now[k] += ((want[k] ? 1 : 0) - now[k]) * ease;
    now.zoom += ((want.small ? .46 : 1) - now.zoom) * ease;
    const tone = want.own ? AQUA : GOLD;
    for (const k of ['metal', 'wire']) tone[k].forEach((v, i) => { now[k][i] += (v - now[k][i]) * ease; });
    if (!still.matches) { clock += step; spin += step * (.045 + now.think * .75 + now.level * .25); }
    fit(); if (!canvas.width) return;
    gl.uniform2f(place.size, canvas.width, canvas.height);
    for (const [k, v] of [['t', clock], ['spin', spin], ['level', now.level], ['think', now.think], ['ask', now.ask], ['zoom', now.zoom]]) gl.uniform1f(place[k], v);
    gl.uniform3fv(place.metal, now.metal); gl.uniform3fv(place.wire, now.wire);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const run = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  return {
    start(node, reader) {
      canvas = node; read = reader;
      if (!build()) { document.body.classList.add('plain-orb'); return; }
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); });
      canvas.addEventListener('webglcontextrestored', () => { if (build()) { canvas.width = 0; run(); } });
      document.addEventListener('visibilitychange', run); run();
    },
  };
})();

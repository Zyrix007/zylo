/**
 * Hand-written GLSL ES 3.00 shaders for Zylo's mobile-safe 3-plane knotted-void WebGL2 engine.
 * - Anti-aliased ribbon triangle strips (visible physical width on 3x DPR AMOLED phones — fixes gl.LINES 1px vanishing).
 * - Zero fragile sign()/floor() attribute unpacking: a_meta = (edgeActive, branchIdx, signedEdge, planeTier).
 * - Explicit highp/mediump fragment precision guard for Adreno / Mali / PowerVR WebGL2 drivers.
 * - Diagnostic solid #FFFFFF alpha=1.0 test ribbon shader (DIAG_VERT_SHADER / DIAG_FRAG_SHADER) for GPU path verification.
 */

export const FILAMENT_VERT_SHADER = `#version 300 es
precision highp float;

in vec3 a_pos;
in float a_phase;
in vec4 a_color;
in vec4 a_meta;

uniform mat4 u_viewProj;
uniform float u_time;
uniform float u_flowAmp;
uniform float u_pulsePhase;
uniform float u_waveProgress;
uniform float u_waveActiveBranch;
uniform float u_energy;
uniform float u_pointSize;
uniform float u_isPoints;

out vec4 v_color;
out float v_isPoint;
out float v_edgeDist;
out float v_softness;

vec3 curlFlow(vec3 p, float t) {
  float a = sin(p.y * 2.15 + t * 0.68) - cos(p.z * 1.95 - t * 0.52 + p.x * 1.35);
  float b = cos(p.x * 2.05 + t * 0.58) - sin(p.z * 1.75 + t * 0.46 - p.y * 1.25);
  float c = sin(p.x * 1.55 + p.y * 1.70 - t * 0.41);
  return vec3(a, b, c);
}

void main() {
  float edgeActive = a_meta.x;
  float branchIdx = a_meta.y;
  float signedEdge = a_meta.z;
  float planeTier = a_meta.w;

  float isNear = step(1.5, planeTier);
  float isFar = 1.0 - step(0.5, planeTier);
  float pulseMask = mix(1.0, 0.35, isFar);

  float ampScale = mix(0.62, 1.05, isNear);
  vec3 disp = curlFlow(a_pos, u_time) * (u_flowAmp * ampScale);
  vec3 worldPos = a_pos + disp;

  vec4 clip = u_viewProj * vec4(worldPos, 1.0);
  gl_Position = clip;

  float depthFade = clamp(1.28 - clip.w * 0.11, 0.32, 1.0);
  float flowShimmer = 0.82 + 0.18 * sin(a_phase * 12.0 - u_time * 1.35 + branchIdx * 1.17);

  // Staggered pinpoint cyan synaptic wave firing outward on portal entry.
  float stagger = branchIdx * 0.10;
  float wavePos = u_waveProgress - stagger;
  float waveDist = abs(a_phase - wavePos);
  float waveHit = 0.0;
  if (u_waveProgress >= 0.0 && wavePos >= -0.15 && wavePos <= 1.25) {
    waveHit = exp(-waveDist * waveDist * 40.0);
    if (u_waveActiveBranch > 0.5) {
      waveHit *= mix(0.32, 1.2, edgeActive);
    }
  }

  // Ambient slow white/cyan pulse traveling down knots.
  float travelDist = abs(fract(a_phase - u_pulsePhase - branchIdx * 0.19 + 4.0) - 0.5);
  float ambientImpulse = smoothstep(0.085, 0.0, travelDist) * pulseMask;

  vec3 baseRgb = a_color.rgb;
  vec3 cyan = vec3(0.0, 0.898, 1.0);
  vec3 whiteHot = vec3(1.0, 1.0, 1.0);

  vec3 rgb = mix(baseRgb, whiteHot, ambientImpulse * 0.72);
  // Keep cyan whisper-quiet (~2%): delicate active node pulse crests and portal wave only.
  float cyanMix = clamp(waveHit * 0.32 + edgeActive * ambientImpulse * 0.24, 0.0, 0.65);
  rgb = mix(rgb, cyan, cyanMix);

  float alpha = a_color.a * depthFade * flowShimmer * u_energy;
  alpha = clamp(alpha + (waveHit * 0.38 + ambientImpulse * 0.26) * u_energy, 0.0, 1.0);

  if (u_isPoints > 0.5) {
    gl_PointSize = max(2.5, u_pointSize / max(0.8, clip.w * 0.34));
    alpha = clamp(a_color.a * depthFade * u_energy + waveHit * 0.45, 0.0, 1.0);
  }

  v_color = vec4(rgb, alpha);
  v_isPoint = u_isPoints;
  v_edgeDist = clamp(signedEdge, -1.0, 1.0);
  v_softness = mix(0.65, mix(0.46, 0.28, isNear), 1.0 - isFar);
}`;

export const FILAMENT_FRAG_SHADER = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

in vec4 v_color;
in float v_isPoint;
in float v_edgeDist;
in float v_softness;
out vec4 outColor;

void main() {
  if (v_isPoint > 0.5) {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float base = max(0.0, 1.0 - r);
    float core = pow(base, 4.2);
    float halo = pow(base, 1.8) * 0.45;
    outColor = vec4(v_color.rgb, clamp(v_color.a * (core + halo), 0.0, 1.0));
  } else {
    float edge = clamp(1.0 - abs(v_edgeDist), 0.0, 1.0);
    float silk = smoothstep(0.0, max(0.1, v_softness), edge);
    float core = pow(max(0.0, edge), 3.0) * 0.44;
    float alpha = clamp(v_color.a * (silk * 0.36 + core), 0.0, 1.0);
    outColor = vec4(v_color.rgb, alpha);
  }
}`;

export const QUAD_VERT_SHADER = `#version 300 es
precision highp float;

in vec2 a_quad;
out vec2 v_uv;

void main() {
  v_uv = a_quad * 0.5 + 0.5;
  gl_Position = vec4(a_quad, 0.0, 1.0);
}`;

/**
 * Diagnostic solid bright test ribbon (#FFFFFF, alpha 1.0) for GPU self-test & ?gl_diag=1.
 */
export const DIAG_FRAG_SHADER = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

out vec4 outColor;

void main() {
  outColor = vec4(1.0, 1.0, 1.0, 1.0);
}`;

export const HAZE_FRAG_SHADER = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform float u_opacity;
in vec2 v_uv;
out vec4 outColor;

void main() {
  vec2 p1 = (v_uv - vec2(0.5, 0.5)) * vec2(1.1, 1.75);
  float d1 = clamp(1.0 - dot(p1, p1) * 1.15, 0.0, 1.0);
  vec2 p2 = (v_uv - vec2(0.75, 0.72)) * vec2(2.0, 2.0);
  float d2 = clamp(1.0 - dot(p2, p2), 0.0, 1.0);
  vec3 haze = vec3(0.078, 0.094, 0.133) * (d1 * d1 * 0.42) + vec3(0.032) * (d2 * d2 * 0.4);
  outColor = vec4(haze * u_opacity, 1.0);
}`;

export const BRIGHT_FRAG_SHADER = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_threshold;
in vec2 v_uv;
out vec4 outColor;

void main() {
  vec3 c = texture(u_tex, v_uv).rgb * 0.36;
  c += texture(u_tex, v_uv + vec2( u_texel.x,  u_texel.y)).rgb * 0.16;
  c += texture(u_tex, v_uv + vec2(-u_texel.x,  u_texel.y)).rgb * 0.16;
  c += texture(u_tex, v_uv + vec2( u_texel.x, -u_texel.y)).rgb * 0.16;
  c += texture(u_tex, v_uv + vec2(-u_texel.x, -u_texel.y)).rgb * 0.16;

  float lum = max(c.r, max(c.g, c.b));
  float soft = smoothstep(u_threshold, u_threshold + 0.38, lum);
  outColor = vec4(c * soft, 1.0);
}`;

export const KAWASE_FRAG_SHADER = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_offset;
in vec2 v_uv;
out vec4 outColor;

void main() {
  vec2 d = u_texel * (u_offset + 0.5);
  vec3 sum = texture(u_tex, v_uv + vec2( d.x,  d.y)).rgb;
  sum += texture(u_tex, v_uv + vec2(-d.x,  d.y)).rgb;
  sum += texture(u_tex, v_uv + vec2( d.x, -d.y)).rgb;
  sum += texture(u_tex, v_uv + vec2(-d.x, -d.y)).rgb;
  outColor = vec4(sum * 0.25, 1.0);
}`;

export const COMPOSITE_FRAG_SHADER = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform float u_bloomStrength;
uniform float u_opacity;
uniform float u_vignetteStrength;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_refractStrength;
in vec2 v_uv;
out vec4 outColor;

// Clean-room interleaved gradient noise dither to prevent AMOLED dark-gradient banding.
float ignDither(vec2 px) {
  return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
}

// Clean-room superellipse (squircle) SDF for Tier-1 optical lens refraction.
float sdSquircle(vec2 p, vec2 b, float power) {
  vec2 q = abs(p) / max(b, vec2(0.0001));
  return pow(pow(q.x, power) + pow(q.y, power), 1.0 / power) - 1.0;
}

void main() {
  vec2 sampleUv = v_uv;
  float fresnelRim = 0.0;

  if (u_refractStrength > 0.001) {
    float aspect = u_resolution.x / max(1.0, u_resolution.y);
    vec2 centered = (v_uv - vec2(0.5)) * vec2(aspect, 1.0);
    vec2 bounds = vec2(aspect * 0.48, 0.48);
    float d = sdSquircle(centered, bounds, 4.0);
    vec2 eps = vec2(0.008, 0.0);
    vec2 grad = vec2(
      sdSquircle(centered + eps.xy, bounds, 4.0) - sdSquircle(centered - eps.xy, bounds, 4.0),
      sdSquircle(centered + eps.yx, bounds, 4.0) - sdSquircle(centered - eps.yx, bounds, 4.0)
    );
    float glLen = max(0.0001, length(grad));
    vec2 normal = grad / glLen;
    float edgeBand = smoothstep(-0.32, 0.04, d) * (1.0 - smoothstep(0.04, 0.14, d));
    sampleUv = clamp(v_uv - normal * (edgeBand * u_refractStrength), vec2(0.0), vec2(1.0));
    fresnelRim = edgeBand * 0.045;
  }

  vec3 scene = texture(u_scene, sampleUv).rgb;
  vec3 bloom = texture(u_bloom, sampleUv).rgb;
  vec3 col = scene + bloom * u_bloomStrength;
  // Whisper-quiet neutral Fresnel highlight along the optical squircle rim.
  col += vec3(0.88, 0.94, 1.0) * fresnelRim;

  // Airy void vignette preserving subtle depth haze in the center & pure #000000 AMOLED periphery.
  vec2 p = (v_uv - vec2(0.5, 0.5)) * vec2(1.1, 1.32);
  float dist = dot(p, p);
  float vig = 1.0 - smoothstep(0.55, 1.65, dist) * u_vignetteStrength;
  col *= vig;

  float lum = max(col.r, max(col.g, col.b));
  if (lum > 0.004) {
    float g = (ignDither(gl_FragCoord.xy + fract(u_time * 0.37) * 17.0) - 0.5) * 0.008;
    col = max(vec3(0.0), col + g);
  }

  col = min(vec3(1.0), col * u_opacity);
  outColor = vec4(col, 1.0);
}`;

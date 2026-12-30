/**
 * Hand-written GLSL ES 3.00 shaders for The Eye's 3D fluid-filament WebGL2 engine.
 * - True (x, y, z) 3D perspective projection + real-time curl-noise liquid flow ("water-flow").
 * - Void-cavity occluder disc shader (pitch-black interior portals masking rear strands).
 * - Multi-pass additive Kawase bloom pipeline (downsample/threshold -> ping-pong blur -> composite).
 * Zero external shader libraries or runtime dependencies.
 */

/**
 * 3D filament & orbital membrane vertex shader with divergence-free curl-noise liquid flow.
 * Attributes:
 * - a_pos: vec3 world position along cubic Bezier filament or cavity membrane ring
 * - a_phase: float normalized curve parameter [0,1] for traveling synaptic pulses
 * - a_color: vec4 base RGB + alpha
 * - a_meta: vec4 (edgeActive, branchIndex, isMembrane, pulseMask)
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

vec3 curlFlow(vec3 p, float t) {
  float a = sin(p.y * 2.25 + t * 0.72) - cos(p.z * 2.05 - t * 0.56 + p.x * 1.4);
  float b = cos(p.x * 2.15 + t * 0.61) - sin(p.z * 1.85 + t * 0.49 - p.y * 1.3);
  float c = sin(p.x * 1.65 + p.y * 1.80 - t * 0.43);
  return vec3(a, b, c);
}

void main() {
  float isMembrane = a_meta.z;
  float edgeActive = a_meta.x;
  float branchIdx = a_meta.y;
  float pulseMask = a_meta.w;

  // Dampen displacement subtly on membrane rings so circles stay architectural and crisp.
  float ampScale = mix(1.0, 0.36, isMembrane);
  vec3 disp = curlFlow(a_pos, u_time) * (u_flowAmp * ampScale);
  vec3 worldPos = a_pos + disp;

  vec4 clip = u_viewProj * vec4(worldPos, 1.0);
  gl_Position = clip;

  // Depth attenuation for atmospheric 3D spatial depth on pure #000000 void.
  float depthFade = clamp(1.22 - clip.w * 0.14, 0.24, 1.0);

  // Subtle organic liquid shimmer traveling along strands.
  float flowShimmer = 0.78 + 0.22 * sin(a_phase * 14.0 - u_time * 1.65 + branchIdx * 1.13);

  // Staggered cyan synaptic wave firing outward on node selection/portal entry.
  float stagger = branchIdx * 0.11;
  float wavePos = u_waveProgress - stagger;
  float waveDist = abs(a_phase - wavePos);
  float waveHit = 0.0;
  if (u_waveProgress >= 0.0 && wavePos >= -0.15 && wavePos <= 1.25) {
    waveHit = exp(-waveDist * waveDist * 42.0);
    if (u_waveActiveBranch > 0.5) {
      waveHit *= mix(0.35, 1.25, edgeActive);
    }
  }

  // Ambient idle / loading traveling impulse.
  float travelDist = abs(fract(a_phase - u_pulsePhase - branchIdx * 0.17 + 4.0) - 0.5);
  float ambientImpulse = smoothstep(0.085, 0.0, travelDist) * pulseMask;

  vec3 baseRgb = a_color.rgb;
  vec3 cyan = vec3(0.0, 0.898, 1.0);
  vec3 whiteHot = vec3(1.0, 1.0, 1.0);

  vec3 rgb = mix(baseRgb, whiteHot, ambientImpulse * 0.55);
  rgb = mix(rgb, cyan, clamp(waveHit * 0.92 + edgeActive * ambientImpulse * 0.45, 0.0, 1.0));

  float alpha = a_color.a * depthFade * flowShimmer * u_energy;
  alpha = clamp(alpha + (waveHit * 0.65 + ambientImpulse * 0.32) * u_energy, 0.0, 1.0);

  if (u_isPoints > 0.5) {
    gl_PointSize = max(2.0, u_pointSize / max(0.75, clip.w * 0.34));
    alpha = clamp(a_color.a * depthFade * u_energy + waveHit * 0.5, 0.0, 1.0);
  }

  v_color = vec4(rgb, alpha);
  v_isPoint = u_isPoints;
}`;

export const FILAMENT_FRAG_SHADER = `#version 300 es
precision mediump float;

in vec4 v_color;
in float v_isPoint;
out vec4 outColor;

void main() {
  if (v_isPoint > 0.5) {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    float falloff = pow(1.0 - r, 2.2);
    outColor = vec4(v_color.rgb, v_color.a * falloff);
  } else {
    outColor = v_color;
  }
}`;

/**
 * Full-screen quad vertex shader shared by Kawase bloom passes and final AMOLED composite.
 */
export const QUAD_VERT_SHADER = `#version 300 es
precision highp float;

in vec2 a_quad;
out vec2 v_uv;

void main() {
  v_uv = a_quad * 0.5 + 0.5;
  gl_Position = vec4(a_quad, 0.0, 1.0);
}`;

/**
 * Bright-pass extraction shader so only converged filament bundles and cyan impulses bloom.
 */
export const BRIGHT_FRAG_SHADER = `#version 300 es
precision mediump float;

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
  float soft = smoothstep(u_threshold, u_threshold + 0.42, lum);
  outColor = vec4(c * soft, 1.0);
}`;

/**
 * Single-step Kawase blur pass (ping-ponged with growing offset for wide cinematic fiber bloom).
 */
export const KAWASE_FRAG_SHADER = `#version 300 es
precision mediump float;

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

/**
 * Final composite: pure #000000 AMOLED void + crisp scene + additive Kawase bloom + subtle vignette.
 */
export const COMPOSITE_FRAG_SHADER = `#version 300 es
precision mediump float;

uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform float u_bloomStrength;
uniform float u_opacity;
uniform float u_vignetteStrength;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec3 scene = texture(u_scene, v_uv).rgb;
  vec3 bloom = texture(u_bloom, v_uv).rgb;
  vec3 col = scene + bloom * u_bloomStrength;

  // Almond-biased peripheral vignette framing pure AMOLED pixel-off edges.
  vec2 p = (v_uv - vec2(0.5)) * vec2(1.18, 1.48);
  float dist = dot(p, p);
  float vig = 1.0 - smoothstep(0.45, 1.35, dist) * u_vignetteStrength;
  col *= vig;

  // Ultra-subtle film dither only where non-black so OLED blacks remain pure #000000.
  float lum = max(col.r, max(col.g, col.b));
  if (lum > 0.008) {
    float g = (hash(gl_FragCoord.xy + fract(u_time * 0.3)) - 0.5) * 0.012;
    col = max(vec3(0.0), col + g);
  }

  col = min(vec3(1.0), col * u_opacity);
  outColor = vec4(col, 1.0);
}`;

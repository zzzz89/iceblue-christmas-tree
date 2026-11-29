import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Vector2, Vector4 } from 'three';
import { CUE, VISUAL, smooth } from './config.js';

export function makeOptics(camera) {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tSceneDepth: { value: null },
      uPixel: { value: new Vector2() },
      uLens: { value: new Vector4(camera.near, camera.far, 7, 0) },
      uExposure: { value: 1 },
    },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform sampler2D tSceneDepth;
    uniform vec2 uPixel;
    uniform vec4 uLens;
    uniform float uExposure;
    varying vec2 vUv;

    float linearDepth(vec2 uv) {
      float raw = texture2D(tSceneDepth, uv).x;
      return (uLens.x * uLens.y) / (uLens.y - raw * (uLens.y - uLens.x));
    }

    vec3 tap(vec2 uv, float centerDepth, inout float weight) {
      float depth = linearDepth(uv);
      float similar = 1. - smoothstep(.12, .70, abs(depth - centerDepth) / max(1., centerDepth));
      weight += similar;
      return texture2D(tDiffuse, uv).rgb * similar;
    }

    void main() {
      vec3 color = texture2D(tDiffuse, vUv).rgb;
      if (uLens.w > .003) {
        float depth = linearDepth(vUv);
        float separation = abs(depth - uLens.z) / max(1., depth);
        float circle = 2.9 * smoothstep(.032, .52, separation) * uLens.w;
        if (circle > .35) {
          vec2 offset = uPixel * circle;
          float weight = 1.55;
          color *= weight;
          color += tap(vUv + offset * vec2(.875, .483), depth, weight);
          color += tap(vUv - offset * vec2(.875, .483), depth, weight);
          color += tap(vUv + offset * vec2(-.483, .875), depth, weight);
          color += tap(vUv - offset * vec2(-.483, .875), depth, weight);
          color /= weight;
        }
      }
      vec2 p = (vUv - .5) * vec2(.91, .72);
      float vignette = 1. - smoothstep(.22, .64, length(p)) * .32;
      gl_FragColor = vec4(color * vignette * uExposure, 1.);
    }`,
  });

  return {
    pass,
    update(time, lens, target, quality) {
      pass.uniforms.tSceneDepth.value = target.depthTexture;
      pass.uniforms.uPixel.value.set(1 / target.width, 1 / target.height);
      pass.uniforms.uLens.value.z = lens.focus;
      pass.uniforms.uLens.value.w = quality > 0 && target.depthTexture ? lens.amount : 0;
      const past = Math.max(0, time - CUE.ignition);
      pass.uniforms.uExposure.value = 1 + .10 * smooth(CUE.ignition, CUE.ignition + .11, time) * Math.exp(-past * 3.9);
    },
  };
}

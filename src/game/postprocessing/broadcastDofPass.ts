import * as THREE from 'three';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';

export interface BroadcastDofOptions {
  focus?: number;
  aperture?: number;
  maxblur?: number;
}

/**
 * TV-broadcast shallow Depth-of-Field BokehPass tuned for 3D cricket arenas.
 * Temporarily hides `depthWrite === false` objects (volumetric floodlight beams,
 * additive halos, trajectory ribbons, and particles) during the depth pre-pass
 * so distant floodlights melt into soft bokeh without harsh depth cutout silhouettes.
 */
export class BroadcastDofPass extends BokehPass {
  private readonly _hiddenDuringDepthPass: THREE.Object3D[] = [];

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    options: BroadcastDofOptions = {}
  ) {
    super(scene, camera, {
      focus: options.focus ?? 8.5,
      aperture: options.aperture ?? 0.00022,
      maxblur: options.maxblur ?? 0.0072,
    });
  }

  public setFocus(distanceM: number): void {
    (this.uniforms as Record<string, THREE.IUniform>).focus.value = THREE.MathUtils.clamp(
      distanceM,
      1.8,
      140
    );
  }

  public setAperture(aperture: number): void {
    (this.uniforms as Record<string, THREE.IUniform>).aperture.value = aperture;
  }

  public setMaxBlur(maxblur: number): void {
    (this.uniforms as Record<string, THREE.IUniform>).maxblur.value = maxblur;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    const hidden = this._hiddenDuringDepthPass;
    hidden.length = 0;

    // Hide transparent/additive depthWrite-off overlays (beams, halos, trails, particles)
    // so overrideMaterial depth rendering only captures solid stadium & player geometry.
    this.scene.traverse((obj) => {
      if (!obj.visible) return;
      if (obj instanceof THREE.Sprite || obj instanceof THREE.Points || obj instanceof THREE.Line) {
        obj.visible = false;
        hidden.push(obj);
        return;
      }
      if (obj instanceof THREE.Mesh) {
        const mat = obj.material;
        const isDepthless = Array.isArray(mat)
          ? mat.length > 0 && mat.every((m) => m && m.depthWrite === false)
          : Boolean(mat && mat.depthWrite === false);
        if (isDepthless) {
          obj.visible = false;
          hidden.push(obj);
        }
      }
    });

    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      for (let i = 0; i < hidden.length; i++) {
        hidden[i].visible = true;
      }
      hidden.length = 0;
    }
  }
}

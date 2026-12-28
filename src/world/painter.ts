import { BufferAttribute, BufferGeometry, Mesh, Scene, SkinnedMesh, type Camera, type Material, type WebGLRenderer } from 'three';

export const SOLID = 1; // the layer of what casts shadows. Three.js draws the children of a part too, and the glow of a lamp must not hide what is behind it.

const flat = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
const solid = flat.clone().setAttribute('normal', new BufferAttribute(new Float32Array(9), 3));

/** Stands for what a pass over a whole texture is drawn with, to compile its shader ahead: which one three.js makes depends also on what the thing has. */
export const standIn = (material: Material | null) => new Mesh(flat, material!);

/** Draws some things of the scene all in one material, for depths and shadows. Their real parents know nothing of it. */
export class Painter {
  private stages: Scene[];

  constructor(makeMaterial: () => Material) {
    // One material for what has bones and one for the rest: three.js looks for another program each time one goes from the first to the second.
    this.stages = [0, 1].map(() => Object.assign(new Scene(), { overrideMaterial: makeMaterial(), matrixWorldAutoUpdate: false }));
  }

  /** To compile its shaders ahead. */
  get standIns(): Mesh[] {
    return this.stages.map(({ overrideMaterial }, i) => new (i ? SkinnedMesh : Mesh)(solid, overrideMaterial!));
  }

  /** The parts must be on the layer `SOLID`, and their places in the world up to date. */
  draw(renderer: WebGLRenderer, parts: Mesh[], eye: Camera): void {
    const { mask } = eye.layers;
    eye.layers.set(SOLID);
    this.stages.forEach((stage, i) => {
      stage.children = parts.filter((part) => part instanceof SkinnedMesh === (i === 1));
      if (!stage.children.length) return;
      renderer.render(stage, eye);
      renderer.info.render.frame--; // still the same frame, or three.js would work out every skeleton again for each map
      stage.children = [];
    });
    eye.layers.mask = mask;
  }
}

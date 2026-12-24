import type * as THREE from 'three';

export type PlayerRole =
  | 'striker'
  | 'non_striker'
  | 'bowler'
  | 'fielder'
  | 'wicketkeeper'
  | 'umpire';

export interface CricketSkeleton {
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  shoulderL: THREE.Group;
  shoulderR: THREE.Group;
  upperArmL: THREE.Group;
  upperArmR: THREE.Group;
  forearmL: THREE.Group;
  forearmR: THREE.Group;
  handL: THREE.Group;
  handR: THREE.Group;
  thighL: THREE.Group;
  thighR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  shinL: THREE.Group;
  shinR: THREE.Group;
  footL: THREE.Group;
  footR: THREE.Group;
}

export interface PlayerMaterials {
  jerseyMat: THREE.MeshStandardMaterial;
  pantsMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  helmetMat: THREE.MeshStandardMaterial;
  capMat: THREE.MeshStandardMaterial;
  padMat: THREE.MeshStandardMaterial;
}

export interface PlayerBuildOptions {
  jerseyColor?: string;
  pantsColor?: string;
  accentColor?: string;
  helmetColor?: string;
  padColor?: string;
  skinTone?: string;
  hairColor?: string;
  /** Optional beard/stubble style (matches reference striker & non-striker look). */
  facialHair?: 'clean' | 'beard';
  /** Optional long sleeve override (defaults true for wicketkeeper & umpire). */
  longSleeves?: boolean;
  includeShadowDisc?: boolean;
  shadowMaterial?: THREE.Material;
  shadowScale?: number;
  willowTexture?: THREE.CanvasTexture | null;
  ballTexture?: THREE.CanvasTexture | null;
  /** Emissive jersey lift for distant fielders to remain crisp against turf & sightscreens. */
  fieldEmissiveLift?: boolean;
}

export interface BuiltCricketPlayer {
  role: PlayerRole;
  root: THREE.Group;
  body: THREE.Group;
  skeleton: CricketSkeleton;
  materials: PlayerMaterials;
  /** Primary bat pivot (attached cleanly for striker/non-striker animations). */
  batPivot?: THREE.Group;
  /** Cricket ball held in bowler's right hand during run-up / idle. */
  handBall?: THREE.Mesh;
  /** Optional contact shadow disc under the player's feet. */
  shadowDisc?: THREE.Mesh;
  /** Optional LOD group for distant fielders. */
  lod?: THREE.LOD;
  /** Cleanly disposes only per-instance cloned materials (shared assets disposed separately). */
  disposeInstance: () => void;
}

import * as THREE from 'three';
import type { StadiumId } from '../types';

export interface CrowdUniformHandle {
  uCrowdTime: { value: number };
  uCrowdExcite: { value: number };
}

export interface StadiumStyleMeta {
  canopyColor: string;
  midDeckColor: string;
  boardAccentA: string;
  boardAccentB: string;
  floodlightColor: string;
  floodHaloOpacity: number;
  towerCount: number;
  hasRingOfFire: boolean;
  architectureSummary: string;
}

export interface BuiltStadiumArchitecture {
  stadiumId: StadiumId;
  group: THREE.Group;
  meta: StadiumStyleMeta;
  crowdUniforms: CrowdUniformHandle[];
  floodGlowMaterials: THREE.MeshBasicMaterial[];
  haloSprites: THREE.Sprite[];
  beamMeshes?: THREE.Mesh[];
  stats: {
    meshCount: number;
    instancedMeshCount: number;
    crowdCount: number;
    textureCount: number;
    instanceCount?: number;
    materialCount?: number;
    vertexCount?: number;
    estimatedInstanceMemBytes?: number;
  };
  dispose: () => void;
}

export interface StadiumBuildContext {
  maxAniso: number;
  ropeRadius: number;
  fieldRadius: number;
  includeSightscreen: boolean;
  crowdCount: number;
  isNightLike: boolean;
  floodlightColor: string;
  floodHaloOpacity: number;
  volumetricBeams?: boolean;
  homeTeamHex?: string;
  awayTeamHex?: string;
}

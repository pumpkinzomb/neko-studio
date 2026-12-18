import type {DirectorLanguage, DirectorPreset} from './director-core.mjs';

export type ProductionRequest = {idea: string; preset: DirectorPreset; duration: number; language: DirectorLanguage};
export type ProductionRequestIssue = 'request' | 'idea' | 'preset' | 'duration' | 'language';
export type ProductionShotAnswer = {seconds: number; camera: string; action: string; sound: string};
export type ProductionSceneAnswer = {title: string; setting: string; summary: string; shots: ProductionShotAnswer[]};
export type ProductionAnswerPlan = {
  preset: DirectorPreset;
  duration: number;
  title: string;
  synopsis: string;
  style: string;
  continuity: string;
  avoid: string;
  scenes: ProductionSceneAnswer[];
};
export type ProductionAnswerIssue =
  | 'json'
  | 'tooLarge'
  | 'unknownField'
  | 'missingField'
  | 'fieldType'
  | 'fieldEmpty'
  | 'fieldTooLong'
  | 'sceneCount'
  | 'shotCount'
  | 'shotSeconds'
  | 'total';
export type ProductionAnswer = {ok: true; production: ProductionAnswerPlan} | {ok: false; code: ProductionAnswerIssue; path: string};

export const PRODUCTION_MIN_SECONDS: number;
export const PRODUCTION_MAX_SECONDS: number;
export const PRODUCTION_MAX_SCENES: number;
export const PRODUCTION_MAX_SHOTS: number;
export const PRODUCTION_MAX_SHOTS_PER_SCENE: number;
export const PRODUCTION_MIN_SHOT_SECONDS: number;
export const PRODUCTION_MAX_SHOT_SECONDS: number;
export const PRODUCTION_MAX_IDEA: number;
export const PRODUCTION_MAX_ANSWER: number;
export const PRODUCTION_LIMITS: Readonly<Record<
  'title' | 'synopsis' | 'style' | 'continuity' | 'avoid' | 'sceneTitle' | 'setting' | 'summary' | 'camera' | 'action' | 'sound',
  number
>>;

export function checkProductionRequest(value: unknown): ProductionRequestIssue | null;
export function normalizeProductionRequest(value: ProductionRequest): ProductionRequest;
export function maxShotsFor(seconds: number): number;
export function buildProductionMessages(request: ProductionRequest): {system: string; user: string};
export function buildProductionBrief(request: ProductionRequest): string;
export function parseProductionAnswer(raw: unknown, request: ProductionRequest): ProductionAnswer;
export function productionSeconds(scenes: Array<{shots: Array<{seconds: number}>}>): number;

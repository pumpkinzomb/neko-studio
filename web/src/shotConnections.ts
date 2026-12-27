import {shotModel} from '../shot-models.mjs';
import type {AgentConfig} from './types';

export const shotProviders = ['seedance', 'magi'] as const;
export type ShotProvider = typeof shotProviders[number];
export const shotCompany = {seedance: 'BytePlus', magi: 'Sand AI'};
export function connectedShots(config: AgentConfig) {
  return shotProviders.filter(p => config.motion?.[p].configured).map(provider => ({
    provider, company: shotCompany[provider],
    model: shotModel(provider, config.motion?.seedance.endpoint).name,
  }));
}

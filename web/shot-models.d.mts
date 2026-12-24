type ShotModel={name:string;model:string;max:number}
export const shotModels:Record<'seedance'|'magi',ShotModel>
export function shotModel(provider:'seedance'|'magi',endpoint?:string):ShotModel

/** Polish UI strings, keyed by the English source text. One file per area. */
import { CORE } from './core';
import { SERVICES } from './services';
import { WIZARD } from './wizard';
import { PREPROCESSING } from './preprocessing';
import { DENOISING } from './denoising';
import { VISUALIZATION } from './visualization';
import { MISC } from './misc';
import { BACKEND_TEXT } from './backendText';

export const PL: Record<string, string> = {
  ...CORE,
  ...SERVICES,
  ...WIZARD,
  ...PREPROCESSING,
  ...DENOISING,
  ...VISUALIZATION,
  ...MISC,
  ...BACKEND_TEXT,
};

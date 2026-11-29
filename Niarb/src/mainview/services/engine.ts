/**
 * What the user is told when the analysis engine (the local Python process
 * that does the computing) does not answer. One sentence for the whole app
 * (code review CR-3): no terminal commands — the packaged app has no terminal.
 */
import { N_ } from '../i18n';

export const ENGINE_DOWN_MESSAGE = N_(
  "Niarb's analysis engine is not responding. Your settings are kept. Close Niarb and open it again; " +
  'if it keeps happening, the log is in ~/.niarb/logs/.');

export const ENGINE_STARTING_MESSAGE = N_("Niarb's analysis engine is starting…");

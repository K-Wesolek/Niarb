import { useLangStore } from '../i18n';

// The suites assert on the English source strings.
useLangStore.getState().setLang(process.env.NIARB_TEST_LANG === 'pl' ? 'pl' : 'en');

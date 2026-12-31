// /ncaab/game/:id: the shared basketball game page (functions/_bballGame.js).
import { bballGamePage } from '../../_bballGame.js';

export const onRequest = context => bballGamePage(context, 'ncaab');

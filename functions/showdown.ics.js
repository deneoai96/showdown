import {publicEvent} from '../scripts/public-event.mjs';

export const onRequest=context=>publicEvent(context,'calendar');

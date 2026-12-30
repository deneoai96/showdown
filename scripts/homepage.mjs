import {createBookmarks} from '../public/bookmarks.js';
import {venueLinks} from './venue.mjs';
import {calendar} from './event.mjs';
import {publicRevisionIdentity} from '../public/lineup/release.js';

export const escapeHTML=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));

// Use exactly the same wrapper when hashing, building and verifying site.js.
export function homepageScript(source) {
  return '(() => {\n'+venueLinks.toString()+'\n'+calendar.toString()+'\n'+createBookmarks.toString()+'\n'+publicRevisionIdentity.toString()+'\n'+source+'\n})();\n';
}

// The fitting-room page the server renders in headless Chrome (see server/designer.js).
import { Bear } from './bear.js';

const bear = new Bear(document.getElementById('b'), { fur: true });
bear.setMood('happy', 0);
bear.lookAt(0, 0);
window.__dress = (outfit) => {
  bear.setOutfit(outfit);
  return true;
};
window.__bear = bear;
window.__ready = true;

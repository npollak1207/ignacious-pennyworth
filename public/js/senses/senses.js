// The bear's senses on this device, in one place for the rest of the app:
//   app.senses.face        sight (face.js): eye contact and small reactions, if she switched it on
//   app.senses.summary()   a few plain words about her right now ("She is smiling."), '' when he can't see her;
//                          for the conversation to use as a hint. Never pictures, never measurements.
//   app.senses.state()     the same as booleans: { seeing, present, smiling, tired, looking }
import { FaceSense } from './face.js';

export function createSenses(app) {
  const face = new FaceSense(app);
  face.sync();
  return {
    face,
    summary: () => face.summary(),
    state() {
      const s = face.mind.state;
      const seeing = face.running;
      return { seeing, present: seeing && s.present, smiling: seeing && s.present && s.smiling, tired: seeing && s.present && s.tired, looking: seeing && s.present && s.looking };
    },
  };
}

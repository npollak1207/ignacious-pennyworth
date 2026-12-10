// The fitting-room page the server renders in headless Chrome (see server/designer.js): the 3D bear in the
// studio light wearing an outfit ({ pieces } for 3D garments), or the flat bear if WebGL is not available.
const ready = (async () => {
  try {
    const { Stage, webglOK } = await import('./world/stage.js');
    if (!webglOK()) throw new Error('no WebGL');
    const { Bear3D } = await import('./world/bear3d.js');
    const stage = new Stage(document.getElementById('c'), { quality: 'high' });
    const bear = stage.add(new Bear3D({ stage, still: true }));
    stage.setRoomVisible(false);
    stage.frame({ rect: { left: 30, top: 40, width: innerWidth - 60, height: innerHeight - 70 } });
    bear.setMood('happy', 0);
    bear.lookAt(0, 0.1);
    window.__dress = (outfit) => {
      bear.setOutfit(outfit?.pieces?.length ? { pieces: outfit.pieces } : null);
      return true;
    };
    window.__bear = bear;
    stage.start();
    document.getElementById('b').remove();
  } catch (e) {
    console.warn('fitting room: flat bear', e.message);
    document.getElementById('c').remove();
    const { Bear } = await import('./bear.js');
    const bear = new Bear(document.getElementById('b'), { fur: true });
    bear.setMood('happy', 0);
    bear.lookAt(0, 0);
    window.__dress = (outfit) => {
      bear.setOutfit(outfit);
      return true;
    };
    window.__bear = bear;
  }
})();
ready.then(() => setTimeout(() => (window.__ready = true), 300));

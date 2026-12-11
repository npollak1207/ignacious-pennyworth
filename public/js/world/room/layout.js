// The room's measurements in metres (the bear sits at the origin facing +z, the back wall is behind him).
export const L = {
  WZ: -1.4, // back wall face
  WT: 0.3, // wall thickness (deep reveal)
  HW: 3.4, // half width of the room
  WALL_H: 3.0,
  SKIRT: 0.12,
  DADO: 0.36,
  X0: -1.0, // window opening
  X1: -0.24,
  Y0: 0.36,
  Y1: 2.1,
  GLASS: -1.66, // sky plane, just behind both sashes
};
L.MEET = L.Y0 + (L.Y1 - L.Y0 - 0.03) / 2;

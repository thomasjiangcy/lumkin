import SwiftUI

extension NookPlay {
  static let reading = NookPlay(
    seconds: 4.6,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallButter),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 48, y: 75),
            size: 2.1,
            lean: 0,
            look: CGPoint(x: 0, y: 0.35),
            eyes: .nookAwake,
            wearing: nil,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18),
              move: [
                [0, 0, 0],
                [0.12, -0.75, 0.25],
                [0.3, 0.75, 0.25],
                [0.36, -0.75, 0.25],
                [0.54, 0.75, 0.25],
                [0.62, 0.9, -0.1],
                [0.84, -0.9, -0.1],
                [1, 0, 0],
              ]
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 48, y: 75),
          move: [
            [0, 0, 0],
            [0.12, 0, 0.8],
            [0.56, 0, 0.8],
            [0.7, 0, -0.4],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.12, -2],
            [0.54, 2],
            [0.64, 4],
            [0.84, -4],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookSheet),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .thing(.nookPage),
        moves: NookMoves(
          about: CGPoint(x: 48, y: 73.5),
          turn: [
            [0, 0],
            [0.58, 0],
            [0.65, -14],
            [0.79, 14],
            [0.86, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.58, 1, 1],
            [0.86, -1, 1],
            [1, -1, 1],
          ],
          shown: [
            [0, 0],
            [0.57, 0],
            [0.58, 1],
            [0.86, 1],
            [0.87, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookBook),
        moves: NookMoves()
      ),
    ]
  )

  static let watering = NookPlay(
    seconds: 4.2,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallLeaf),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 35, y: 83),
            size: 1.8,
            lean: 4,
            look: CGPoint(x: 0.7, y: 0.1),
            eyes: .nookAwake,
            wearing: nil,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18),
              move: [
                [0, 0, 0],
                [0.2, 0.3, 0.5],
                [0.3, 0.3, 0.5],
                [0.68, 0.3, 0.3],
                [0.86, 0, -0.2],
                [1, 0, 0],
              ]
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 35, y: 83),
          turn: [
            [0, 0],
            [0.2, 8],
            [0.68, 8],
            [0.84, -2],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookPlant),
        moves: NookMoves(
          about: CGPoint(x: 64, y: 76),
          turn: [
            [0, 0],
            [0.3, 0],
            [0.341, 6.152],
            [0.422, -4.621],
            [0.503, 3.309],
            [0.584, -2.215],
            [0.666, 1.34],
            [0.747, -0.684],
            [0.828, 0.246],
            [0.909, -0.027],
            [0.95, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.28, 1, 1],
            [0.7, 1.3, 1.3],
            [0.88, 1.3, 1.3],
            [1, 1, 1],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookPot),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .thing(.nookCan),
        moves: NookMoves(
          about: CGPoint(x: 49, y: 57),
          move: [
            [0, 0, 0],
            [0.2, 2, -3],
            [0.68, 2, -3],
            [0.86, 0, 0],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.2, 20],
            [0.68, 20],
            [0.86, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrips),
        moves: NookMoves(
          shown: [
            [0, 1],
            [0.1, 0],
            [0.9, 0],
            [1, 1],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrop),
        moves: NookMoves(
          move: [
            [0, 0, 0],
            [0.2, 0, 0],
            [0.31, 0, 9.5],
            [1, 0, 0],
          ],
          shown: [
            [0, 0],
            [0.2, 0],
            [0.21, 1],
            [0.3, 1],
            [0.31, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrop),
        moves: NookMoves(
          move: [
            [0, 1.3, 0],
            [0.275, 1.3, 0],
            [0.385, 1.3, 9.5],
            [1, 1.3, 0],
          ],
          shown: [
            [0, 0],
            [0.275, 0],
            [0.285, 1],
            [0.375, 1],
            [0.385, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrop),
        moves: NookMoves(
          move: [
            [0, 2.6, 0],
            [0.35, 2.6, 0],
            [0.46, 2.6, 9.5],
            [1, 2.6, 0],
          ],
          shown: [
            [0, 0],
            [0.35, 0],
            [0.36, 1],
            [0.45, 1],
            [0.46, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrop),
        moves: NookMoves(
          move: [
            [0, 0, 0],
            [0.425, 0, 0],
            [0.535, 0, 9.5],
            [1, 0, 0],
          ],
          shown: [
            [0, 0],
            [0.425, 0],
            [0.435, 1],
            [0.525, 1],
            [0.535, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrop),
        moves: NookMoves(
          move: [
            [0, 1.3, 0],
            [0.5, 1.3, 0],
            [0.61, 1.3, 9.5],
            [1, 1.3, 0],
          ],
          shown: [
            [0, 0],
            [0.5, 0],
            [0.51, 1],
            [0.6, 1],
            [0.61, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookDrop),
        moves: NookMoves(
          move: [
            [0, 2.6, 0],
            [0.575, 2.6, 0],
            [0.685, 2.6, 9.5],
            [1, 2.6, 0],
          ],
          shown: [
            [0, 0],
            [0.575, 0],
            [0.585, 1],
            [0.675, 1],
            [0.685, 0],
            [1, 0],
          ]
        )
      ),
    ]
  )

  static let keys = NookPlay(
    seconds: 3.8,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallSky),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 40, y: 83),
            size: 2.05,
            lean: 3,
            look: CGPoint(x: 0.5, y: 0),
            eyes: .nookAwake,
            wearing: nil,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18),
              move: [
                [0, 0, 0],
                [0.24, 0.4, 0],
                [0.4, 0.5, -0.7],
                [0.75, 0.5, -0.5],
                [1, 0, 0],
              ]
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 40, y: 83),
          move: [
            [0, 0, 0],
            [0.3, 0, 0],
            [0.42, 0, -1.5],
            [0.54, 0, 0],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.12, -4],
            [0.24, 11],
            [0.36, 2],
            [0.6, -3],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookKey),
        moves: NookMoves(
          about: CGPoint(x: 63, y: 83),
          turn: [
            [0, 0],
            [0.2, 0],
            [0.251, 14.658],
            [0.354, -10.495],
            [0.457, 7.026],
            [0.56, -4.25],
            [0.663, 2.168],
            [0.766, -0.781],
            [0.869, 0.087],
            [0.92, 0],
            [1, 0],
          ]
        )
      ),
    ]
  )

  static let music = NookPlay(
    seconds: 4.8,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallWarm),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 47, y: 83),
            size: 2.2,
            lean: -3,
            look: CGPoint(x: 0, y: 0),
            eyes: .nookAsleep,
            wearing: .nookHeadphones,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18)
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 47, y: 83),
          move: [
            [0, 0, 0],
            [0.125, 0, -1.6],
            [0.25, 0, 0],
            [0.375, 0, -1.6],
            [0.5, 0, 0],
            [0.625, 0, -1.6],
            [0.75, 0, 0],
            [0.875, 0, -1.6],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.125, 6],
            [0.375, -6],
            [0.625, 6],
            [0.875, -6],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookNote),
        moves: NookMoves(
          about: CGPoint(x: 65, y: 46),
          move: [
            [0, 0, 0],
            [0.385, 0, -10],
            [0.4, 0, 3],
            [0.87, 0, -10],
            [0.885, 0, 3],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.125, 9],
            [0.375, -9],
            [0.625, 9],
            [0.875, -9],
            [1, 0],
          ],
          shown: [
            [0, 1],
            [0.27, 1],
            [0.385, 0],
            [0.4, 0],
            [0.48, 1],
            [0.76, 1],
            [0.87, 0],
            [0.885, 0],
            [0.97, 1],
            [1, 1],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookNote),
        moves: NookMoves(
          about: CGPoint(x: 65, y: 46),
          move: [
            [0, -35, 4],
            [0.135, -35, 4],
            [0.6, -35, -9],
            [0.635, -35, 4],
            [0.98, -35, -6],
            [1, -35, 4],
          ],
          turn: [
            [0, 0],
            [0.125, -9],
            [0.375, 9],
            [0.625, -9],
            [0.875, 9],
            [1, 0],
          ],
          scale: [
            [0, 0.8, 0.8],
            [1, 0.8, 0.8],
          ],
          shown: [
            [0, 0],
            [0.135, 0],
            [0.235, 1],
            [0.46, 1],
            [0.6, 0],
            [0.635, 0],
            [0.735, 1],
            [0.88, 1],
            [0.98, 0],
            [1, 0],
          ]
        )
      ),
    ]
  )

  static let photos = NookPlay(
    seconds: 4,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallButter),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 48, y: 74),
            size: 2.1,
            lean: 0,
            look: CGPoint(x: 0, y: -0.1),
            eyes: .nookAwake,
            wearing: nil,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18),
              move: [
                [0, 0, 0],
                [0.5, 0, 0],
                [0.62, 0.6, -0.4],
                [0.76, 0.6, -0.4],
                [0.9, 0, 0],
                [1, 0, 0],
              ],
              scale: [
                [0, 1, 1],
                [0.12, 1, 1],
                [0.2, 1, 0.25],
                [0.42, 1, 0.25],
                [0.5, 1, 1],
                [0.77, 1, 1],
                [0.8, 1, 0.1],
                [0.83, 1, 1],
                [1, 1, 1],
              ]
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 48, y: 74),
          move: [
            [0, 0, 0],
            [0.18, 0, 5],
            [0.42, 0, 5],
            [0.54, 0, -2.5],
            [0.7, 0, 0],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.18, 3],
            [0.42, 3],
            [0.56, -3],
            [0.8, 2],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookCamera),
        moves: NookMoves(
          about: CGPoint(x: 48, y: 76.8),
          move: [
            [0, 0, 0],
            [0.34, 0, 0],
            [0.38, 0, 1.4],
            [0.5, 0, 0],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.34, 0],
            [0.38, -2],
            [0.5, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookLens),
        moves: NookMoves(
          about: CGPoint(x: 48, y: 76.8),
          move: [
            [0, 0, 0],
            [0.34, 0, 0],
            [0.38, 0, 1.4],
            [0.5, 0, 0],
            [1, 0, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.32, 1, 1],
            [0.37, 0.25, 0.25],
            [0.46, 1, 1],
            [1, 1, 1],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookFlash),
        moves: NookMoves(
          about: CGPoint(x: 66, y: 60),
          turn: [
            [0, 0],
            [0.2, 0],
            [0.35, -40],
            [0.6, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.2, 0, 0],
            [0.35, 0, 0],
            [0.41, 1.6, 1.6],
            [0.56, 1, 1],
            [1, 1, 1],
          ]
        )
      ),
    ]
  )

  static let stars = NookPlay(
    seconds: 5.4,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallSky),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 34, y: 83),
            size: 1.8,
            lean: 4,
            look: CGPoint(x: 0.7, y: -0.6),
            eyes: .nookAwake,
            wearing: nil,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18),
              move: [
                [0, 0, 0],
                [0.12, 0, 0.9],
                [0.36, 0, 1],
                [0.46, -0.5, -0.3],
                [0.62, -0.5, -0.3],
                [0.84, 0, 0],
                [1, 0, 0],
              ],
              scale: [
                [0, 1, 1],
                [0.08, 1, 1],
                [0.14, 1, 0.45],
                [0.36, 1, 0.45],
                [0.42, 1, 1],
                [1, 1, 1],
              ]
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 34, y: 83),
          move: [
            [0, 0, 0],
            [0.36, 0, 0],
            [0.44, 0, -1.8],
            [0.54, 0, 0],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.12, 7],
            [0.36, 5],
            [0.46, -7],
            [0.62, -5],
            [0.84, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookStand),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .thing(.nookTelescope),
        moves: NookMoves(
          about: CGPoint(x: 60, y: 61),
          turn: [
            [0, 0],
            [0.1, 0],
            [0.34, -27],
            [0.56, -27],
            [0.82, 0],
            [1, 0],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookNearStar),
        moves: NookMoves(
          about: CGPoint(x: 64, y: 37),
          turn: [
            [0, 0],
            [0.02, 0],
            [0.1, 40],
            [0.22, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.02, 1, 1],
            [0.1, 1.5, 1.5],
            [0.22, 1, 1],
            [1, 1, 1],
          ]
        )
      ),
      NookLayer(
        drawing: .thing(.nookFarStar),
        moves: NookMoves(
          about: CGPoint(x: 50, y: 28),
          turn: [
            [0, 0],
            [0.34, 0],
            [0.44, 40],
            [0.58, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.34, 1, 1],
            [0.44, 1.9, 1.9],
            [0.58, 1, 1],
            [1, 1, 1],
          ]
        )
      ),
    ]
  )

  static let resting = NookPlay(
    seconds: 5.2,
    layers: [
      NookLayer(
        drawing: .thing(.nookWallWarm),
        moves: NookMoves()
      ),
      NookLayer(
        drawing: .lumkin(
          NookLumkin(
            at: CGPoint(x: 48, y: 83),
            size: 2.25,
            lean: 0,
            look: CGPoint(x: 0, y: 0),
            eyes: .nookAwake,
            wearing: nil,
            eyeMoves: NookMoves(
              about: CGPoint(x: 12, y: 18),
              move: [
                [0, 0, 0],
                [0.08, -0.9, -0.2],
                [0.26, -0.9, -0.2],
                [0.34, 0.9, -0.2],
                [0.5, 0.9, -0.2],
                [0.6, 0, 0],
                [1, 0, 0],
              ],
              scale: [
                [0, 1, 1],
                [0.6, 1, 1],
                [0.74, 1, 0.2],
                [0.84, 1, 0.2],
                [0.88, 1, 1],
                [1, 1, 1],
              ]
            )
          )),
        moves: NookMoves(
          about: CGPoint(x: 48, y: 83),
          move: [
            [0, 0, 0],
            [0.84, 0, 0],
            [0.9, 0, -2.2],
            [0.97, 0, 0],
            [1, 0, 0],
          ],
          turn: [
            [0, 0],
            [0.1, -4],
            [0.26, -4],
            [0.36, 4],
            [0.5, 4],
            [0.62, 0],
            [1, 0],
          ],
          scale: [
            [0, 1, 1],
            [0.6, 1, 1],
            [0.76, 1.03, 0.94],
            [0.84, 1.03, 0.94],
            [0.9, 0.98, 1.04],
            [0.97, 1, 1],
            [1, 1, 1],
          ]
        )
      ),
    ]
  )
}

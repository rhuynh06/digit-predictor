import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { BACKEND_URL } from '../config'

type RequestState = 'idle' | 'waiting' | 'predicting' | 'ready' | 'error'
type DrawingTool = 'ink' | 'eraser'

interface PredictionHistoryItem {
  id: number
  digit: number
  confidence: number
  time: string
  challengeResult?: boolean
}

interface ChallengeResult {
  correct: boolean
  predictedDigit: number
}

function isPredictionResponse(value: unknown): value is { prediction: number[] } {
  if (typeof value !== 'object' || value === null || !('prediction' in value)) {
    return false
  }

  const scores = value.prediction
  return (
    Array.isArray(scores) &&
    scores.length === 10 &&
    scores.every(
      (score: unknown) => typeof score === 'number' && Number.isFinite(score),
    )
  )
}

function DrawingCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const contextRef = useRef<CanvasRenderingContext2D | null>(null)
  const isDrawingRef = useRef(false)
  const undoStackRef = useRef<ImageData[]>([])
  const timeoutRef = useRef<number | null>(null)
  const requestRef = useRef<AbortController | null>(null)
  const requestIdRef = useRef(0)
  const historyIdRef = useRef(0)
  const recordHistoryRef = useRef(false)

  const [brushSize, setBrushSize] = useState(14)
  const [tool, setTool] = useState<DrawingTool>('ink')
  const [isDrawing, setIsDrawing] = useState(false)
  const [undoCount, setUndoCount] = useState(0)
  const [scores, setScores] = useState<number[] | null>(null)
  const [requestState, setRequestState] = useState<RequestState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [history, setHistory] = useState<PredictionHistoryItem[]>([])
  const [challengeTarget, setChallengeTarget] = useState<number | null>(null)
  const [challengeScore, setChallengeScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [challengeResult, setChallengeResult] =
    useState<ChallengeResult | null>(null)

  const prediction =
    scores === null
      ? null
      : scores.reduce(
          (bestDigit, score, digit) =>
            score > scores[bestDigit] ? digit : bestDigit,
          0,
        )
  const confidence = prediction === null ? null : scores?.[prediction] ?? null
  const rankedScores =
    scores?.map((score, digit) => ({ digit, score })).sort((a, b) => b.score - a.score) ??
    []

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    canvas.width = 320
    canvas.height = 320

    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    contextRef.current = context
  }, [])

  useEffect(() => {
    if (contextRef.current) {
      contextRef.current.lineWidth = brushSize
    }
  }, [brushSize])

  const cancelPendingPrediction = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    requestIdRef.current += 1
    requestRef.current?.abort()
    requestRef.current = null
    recordHistoryRef.current = false
  }, [])

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current)
      }
      requestRef.current?.abort()
    },
    [],
  )

  const predictDigit = useCallback(async () => {
    const canvas = canvasRef.current
    if (!canvas) return

    const requestId = ++requestIdRef.current
    const shouldRecordHistory = recordHistoryRef.current
    const controller = new AbortController()
    requestRef.current?.abort()
    requestRef.current = controller
    setRequestState('predicting')
    setErrorMessage('')

    const resizedCanvas = document.createElement('canvas')
    resizedCanvas.width = 28
    resizedCanvas.height = 28
    const context = resizedCanvas.getContext('2d')
    if (!context) {
      setRequestState('error')
      setErrorMessage('Could not prepare that sketch. Please try again.')
      return
    }

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, 28, 28)
    context.drawImage(canvas, 0, 0, 28, 28)

    try {
      const response = await fetch(`${BACKEND_URL}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: resizedCanvas.toDataURL('image/png') }),
        signal: controller.signal,
      })
      const payload: unknown = await response.json()
      if (!response.ok || !isPredictionResponse(payload)) {
        throw new Error('Prediction request failed')
      }

      if (requestId !== requestIdRef.current) return

      const nextScores = payload.prediction
      const nextDigit = nextScores.reduce(
        (bestDigit, score, digit) =>
          score > nextScores[bestDigit] ? digit : bestDigit,
        0,
      )
      setScores(nextScores)
      setRequestState('ready')
      if (shouldRecordHistory) {
        setHistory((currentHistory) =>
          [
            {
              id: ++historyIdRef.current,
              digit: nextDigit,
              confidence: nextScores[nextDigit],
              time: new Date().toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              }),
            },
            ...currentHistory,
          ].slice(0, 6),
        )
      }
    } catch {
      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return
      }
      setRequestState('error')
      setErrorMessage('Prediction unavailable. Check the backend and try again.')
    } finally {
      if (requestId === requestIdRef.current) {
        requestRef.current = null
      }
    }
  }, [])

  const queuePrediction = useCallback((recordHistory = true) => {
    cancelPendingPrediction()
    recordHistoryRef.current = recordHistory
    setRequestState('waiting')
    timeoutRef.current = window.setTimeout(() => {
      timeoutRef.current = null
      void predictDigit()
    }, 350)
  }, [cancelPendingPrediction, predictDigit])

  const clearCanvas = () => {
    const canvas = canvasRef.current
    const context = contextRef.current
    if (!canvas || !context) return

    cancelPendingPrediction()
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    undoStackRef.current = []
    setUndoCount(0)
    setScores(null)
    setRequestState('idle')
    setErrorMessage('')
    setChallengeResult(null)
    isDrawingRef.current = false
    setIsDrawing(false)
  }

  const getPosition = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  const startDrawing = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!event.isPrimary) return

    const canvas = canvasRef.current
    const context = contextRef.current
    if (!canvas || !context) return

    event.preventDefault()
    cancelPendingPrediction()
    undoStackRef.current.push(context.getImageData(0, 0, canvas.width, canvas.height))
    if (undoStackRef.current.length > 20) {
      undoStackRef.current.shift()
    }
    setUndoCount(undoStackRef.current.length)

    const { x, y } = getPosition(event)
    const strokeColor = tool === 'eraser' ? '#ffffff' : '#11131f'
    context.lineWidth = brushSize
    context.strokeStyle = strokeColor
    context.fillStyle = strokeColor
    context.beginPath()
    context.arc(x, y, brushSize / 2, 0, Math.PI * 2)
    context.fill()
    context.beginPath()
    context.moveTo(x, y)

    canvas.setPointerCapture(event.pointerId)
    isDrawingRef.current = true
    setIsDrawing(true)
    setRequestState('waiting')
    setChallengeResult(null)
  }

  const draw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !contextRef.current) return

    const { x, y } = getPosition(event)
    contextRef.current.lineTo(x, y)
    contextRef.current.stroke()
    queuePrediction(false)
  }

  const finishDrawing = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return

    isDrawingRef.current = false
    setIsDrawing(false)
    contextRef.current?.closePath()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    queuePrediction()
  }

  const undo = () => {
    const canvas = canvasRef.current
    const context = contextRef.current
    const previousImage = undoStackRef.current.pop()
    if (!canvas || !context || !previousImage) return

    context.putImageData(previousImage, 0, 0)
    setUndoCount(undoStackRef.current.length)
    setChallengeResult(null)
    queuePrediction()
  }

  const startChallenge = () => {
    clearCanvas()
    setChallengeTarget(Math.floor(Math.random() * 10))
    setChallengeScore(0)
    setStreak(0)
    setChallengeResult(null)
  }

  const nextChallenge = () => {
    clearCanvas()
    setChallengeTarget(Math.floor(Math.random() * 10))
    setChallengeResult(null)
  }

  const checkChallenge = () => {
    if (
      challengeTarget === null ||
      prediction === null ||
      requestState !== 'ready' ||
      isDrawing ||
      challengeResult !== null
    ) {
      return
    }

    const correct = prediction === challengeTarget
    setChallengeResult({ correct, predictedDigit: prediction })
    if (correct) {
      setChallengeScore((currentScore) => currentScore + 1)
      setStreak((currentStreak) => currentStreak + 1)
    } else {
      setStreak(0)
    }
    setHistory((currentHistory) => {
      if (currentHistory.length === 0) return currentHistory
      const [latest, ...older] = currentHistory
      return [{ ...latest, challengeResult: correct }, ...older]
    })
  }

  const statusLabel = isDrawing
    ? 'DRAWING'
    : requestState === 'waiting'
      ? 'READING SKETCH'
      : requestState === 'predicting'
        ? 'THINKING'
        : requestState === 'error'
          ? 'OFFLINE'
          : requestState === 'ready'
            ? 'LIVE RESULT'
            : 'READY'

  return (
    <div className="arcade-shell">
      <header className="site-header">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            <span>0</span>
            <span>1</span>
            <span>1</span>
            <span>0</span>
          </div>
          <div>
            <p className="brand-name">DIGIT<span>LAB</span></p>
            <p className="brand-caption">A tiny playground for machine vision</p>
          </div>
        </div>
        <div className="model-badge">
          <span className="badge-light" />
          MNIST CLASSIFIER <span className="badge-divider">/</span> 10 CLASSES
        </div>
      </header>

      <main className="page-content">
        <section className="intro-row">
          <div>
            <p className="eyebrow">DRAW SOMETHING. SEE WHAT THE MODEL SEES.</p>
            <h1>Make a mark.<br /><span>Meet your match.</span></h1>
          </div>
          <p className="intro-copy">
            Sketch a digit and watch a small neural network make its best guess.
            No pressure. The machine is still learning.
          </p>
        </section>

        <div className="workspace-grid">
          <section className="panel drawing-panel" aria-labelledby="drawing-title">
            <div className="panel-heading drawing-heading">
              <div>
                <p className="eyebrow">01 <span className="eyebrow-rule" /> INPUT DECK</p>
                <h2 id="drawing-title">Your canvas</h2>
              </div>
              <span className={`status-pill status-${requestState}`} aria-live="polite">
                <span className="status-dot" />
                {statusLabel}
              </span>
            </div>

            <div className="drawing-tools" aria-label="Drawing tools">
              <div className="tool-switch">
                <button
                  type="button"
                  className={`tool-button ${tool === 'ink' ? 'is-selected' : ''}`}
                  aria-pressed={tool === 'ink'}
                  onClick={() => setTool('ink')}
                >
                  <span className="tool-symbol ink-symbol" aria-hidden="true" />
                  Draw
                </button>
                <button
                  type="button"
                  className={`tool-button ${tool === 'eraser' ? 'is-selected' : ''}`}
                  aria-pressed={tool === 'eraser'}
                  onClick={() => setTool('eraser')}
                >
                  <span className="tool-symbol eraser-symbol" aria-hidden="true" />
                  Erase
                </button>
              </div>
              <button
                type="button"
                className="quiet-button"
                onClick={undo}
                disabled={undoCount === 0}
                aria-label="Undo last stroke"
              >
                <span aria-hidden="true">↶</span> Undo
              </button>
            </div>

            <div className="canvas-stage">
              <div className="canvas-grid" aria-hidden="true" />
              <canvas
                ref={canvasRef}
                className={`drawing-canvas ${tool === 'eraser' ? 'is-erasing' : ''}`}
                aria-label="Draw a handwritten digit"
                onPointerDown={startDrawing}
                onPointerMove={draw}
                onPointerUp={finishDrawing}
                onPointerCancel={finishDrawing}
              />
              <span className="canvas-hint">DRAW HERE</span>
              <span className="canvas-corner canvas-corner-tl" aria-hidden="true" />
              <span className="canvas-corner canvas-corner-br" aria-hidden="true" />
            </div>

            <div className="canvas-controls">
              <label className="brush-control" htmlFor="brush-size">
                <span className="control-title">BRUSH SIZE</span>
                <input
                  id="brush-size"
                  type="range"
                  min="4"
                  max="32"
                  value={brushSize}
                  onChange={(event) => setBrushSize(Number(event.target.value))}
                  aria-valuetext={`${brushSize} pixels`}
                />
                <span className="brush-value">{brushSize}px</span>
              </label>
              <button type="button" className="clear-button" onClick={clearCanvas}>
                <span aria-hidden="true">×</span> Clear
              </button>
            </div>
            <p className="canvas-footnote">
              <span className="keyboard-hint">TIP</span>
              Start with a big, centered digit. The model likes bold strokes.
            </p>
          </section>

          <aside className="insight-column">
            <section className="panel prediction-panel" aria-labelledby="prediction-title">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">02 <span className="eyebrow-rule" /> MODEL OUTPUT</p>
                  <h2 id="prediction-title">The guess</h2>
                </div>
                <span className="sparkle" aria-hidden="true">✦</span>
              </div>
              <div className="guess-display">
                <div className={`guess-digit ${prediction !== null ? 'has-result' : ''}`} aria-live="polite">
                  {prediction ?? '—'}
                </div>
                <div className="guess-meta">
                  <span className="control-title">TOP MATCH</span>
                  <strong>{confidence === null ? '--' : `${Math.round(confidence * 100)}%`}</strong>
                  <span className="guess-caption">
                    {prediction === null
                      ? 'Draw a digit to begin'
                      : `The model thinks it is a ${prediction}`}
                  </span>
                </div>
              </div>
              {errorMessage && (
                <p className="error-message" role="alert">{errorMessage}</p>
              )}
              {requestState === 'waiting' || requestState === 'predicting' ? (
                <p className="thinking-note" aria-live="polite">
                  <span className="thinking-pulse" />
                  Giving your sketch a closer look…
                </p>
              ) : null}
            </section>

            <section className="panel challenge-panel" aria-labelledby="challenge-title">
              <div className="challenge-topline">
                <p className="eyebrow">03 <span className="eyebrow-rule" /> QUICK PLAY</p>
                <span className="challenge-icon" aria-hidden="true">✳</span>
              </div>
              <div className="challenge-heading">
                <div>
                  <h2 id="challenge-title">Digit dash</h2>
                  <p>Can you draw what the model is looking for?</p>
                </div>
                <div className="challenge-stats" aria-label="Challenge score and streak">
                  <span><strong>{challengeScore}</strong><small>SCORE</small></span>
                  <span><strong>{streak}</strong><small>STREAK</small></span>
                </div>
              </div>

              {challengeTarget === null ? (
                <button type="button" className="primary-button" onClick={startChallenge}>
                  Start a run <span aria-hidden="true">↗</span>
                </button>
              ) : (
                <>
                  <div className="challenge-prompt">
                    <span>DRAW THIS DIGIT</span>
                    <strong>{challengeTarget}</strong>
                  </div>
                  {challengeResult && (
                    <p className={`challenge-feedback ${challengeResult.correct ? 'is-correct' : 'is-incorrect'}`}>
                      {challengeResult.correct
                        ? 'Nice read. You matched the model!'
                        : `Not quite — the model guessed ${challengeResult.predictedDigit}.`}
                    </p>
                  )}
                  {challengeResult ? (
                    <button type="button" className="primary-button" onClick={nextChallenge}>
                      Next digit <span aria-hidden="true">↗</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="primary-button"
                      onClick={checkChallenge}
                      disabled={prediction === null || requestState !== 'ready' || isDrawing}
                    >
                      Check answer <span aria-hidden="true">↗</span>
                    </button>
                  )}
                </>
              )}
            </section>

            <section className="panel confidence-panel" aria-labelledby="confidence-title">
              <div className="panel-heading compact-heading">
                <div>
                  <p className="eyebrow">04 <span className="eyebrow-rule" /> PROBABILITY MAP</p>
                  <h2 id="confidence-title">What it considered</h2>
                </div>
                <span className="tiny-label">10 DIGITS</span>
              </div>
              {rankedScores.length > 0 ? (
                <div className="confidence-list">
                  {rankedScores.map(({ digit, score }) => (
                    <div
                      className={`confidence-row ${digit === prediction ? 'is-predicted' : ''}`}
                      key={digit}
                    >
                      <span className="confidence-digit">{digit}</span>
                      <div
                        className="confidence-track"
                        role="meter"
                        aria-label={`Digit ${digit} confidence`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(score * 100)}
                      >
                        <span style={{ width: `${Math.min(100, Math.max(0, score * 100))}%` }} />
                      </div>
                      <span className="confidence-value">{Math.round(score * 100)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="empty-note">Your first sketch will light up the probability map.</p>
              )}
            </section>

            <section className="panel history-panel" aria-labelledby="history-title">
              <div className="panel-heading compact-heading">
                <div>
                  <p className="eyebrow">05 <span className="eyebrow-rule" /> THIS SESSION</p>
                  <h2 id="history-title">Recent reads</h2>
                </div>
                <span className="tiny-label">{history.length}/6</span>
              </div>
              {history.length > 0 ? (
                <ol className="history-list">
                  {history.map((item) => (
                    <li className="history-item" key={item.id}>
                      <span className="history-digit">{item.digit}</span>
                      <span className="history-description">
                        <strong>Digit {item.digit}</strong>
                        <small>{item.time}</small>
                      </span>
                      <span className="history-confidence">{Math.round(item.confidence * 100)}%</span>
                      {item.challengeResult !== undefined && (
                        <span
                          className={`history-result ${item.challengeResult ? 'is-correct' : 'is-incorrect'}`}
                          aria-label={item.challengeResult ? 'Challenge correct' : 'Challenge incorrect'}
                        >
                          {item.challengeResult ? '✓' : '×'}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="empty-note">Predictions from this session will show up here.</p>
              )}
            </section>
          </aside>
        </div>

        <footer className="page-footer">
          <span><span className="footer-sparkle">✦</span> BUILT FOR CURIOUS MINDS</span>
          <span>Predictions are guesses, not magic. Sketches are not saved after this session.</span>
        </footer>
      </main>
    </div>
  )
}

export default DrawingCanvas

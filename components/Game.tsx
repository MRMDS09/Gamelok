import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, BackHandler, Image, Modal, Platform, Pressable, SafeAreaView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, RadialGradient, Rect, Stop, Use } from 'react-native-svg';
import { EdgeSkinDefinitions } from './EdgeSkins';
import { useAudioManager } from './AudioManager';
import {
  BoardEdge,
  BoardMode,
  CpuDifficulty,
  getBoardEdges,
  isPlayableBox,
  OpponentMode,
  StartingPlayerMode,
} from './BoardModes';
import { CHARACTERS, CharacterId } from './Characters';
import { chooseCpuMove, getCpuMoveDelay } from './GameAI';
import { createMatchPlayers, Player } from './MatchPlayers';
import { COLORS } from './theme';

// --- Interfaces (تعريف أنواع البيانات) ---
export type { Player } from './MatchPlayers';

export interface GameState {
  players: Player[];
  currentPlayer: number;
  horizontalLines: LineState[][];
  verticalLines: LineState[][];
  boxes: (number | null)[][]; // تخزن رقم اللاعب الذي أكمل المربع أو null
  gameOver: boolean;
  endedEarly: boolean;
  moveCount: number;
  boxesCompletedLastMove: number;
  lastMove: { edgeId: string; playerIndex: number } | null;
}

// --- Constants (الثوابت) ---
const BOARD_TOUCH_PADDING = 14;
const RESULT_DELAY = 1000;
const BOX_FLASH_DURATION = 250;

function BoxClosureFlash({ x, y, size, color, paused }: {
  x: number; y: number; size: number; color: string; paused: boolean;
}) {
  const [visible, setVisible] = useState(!paused);
  const [opacity] = useState(() => new Animated.Value(0.5));

  useEffect(() => {
    if (!visible) return;
    if (paused) {
      setVisible(false);
      return;
    }

    opacity.setValue(0.5);
    const animation = Animated.timing(opacity, {
      toValue: 0,
      duration: BOX_FLASH_DURATION,
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    animation.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => animation.stop();
  }, [opacity, paused, visible]);

  if (!visible || paused) return null;
  return (
    <Animated.View pointerEvents="none" style={{
      position: 'absolute',
      left: x,
      top: y,
      width: size,
      height: size,
      backgroundColor: color,
      opacity,
    }} />
  );
}

type LineState = number | false | null;

type Edge = BoardEdge & {
  startX: number; startY: number; endX: number; endY: number };
type EdgeDistance = { edge: Edge; distance: number };
type BoardHit = { edge: Edge | null; nearest: EdgeDistance | null;
  second: EdgeDistance | null; result: 'selected' | 'ambiguous' | 'too-far' };
const AMBIGUITY_TOLERANCE = 2;

const mixHexColor = (color: string, target: number, ratio: number) => {
  const normalized = color.trim().replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return color;

  const channels = [0, 2, 4].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16));
  return `#${channels.map((channel) => Math.round(channel + (target - channel) * ratio)
    .toString(16).padStart(2, '0')).join('')}`;
};

const createCompletedSquareGradient = (color: string) => ({
  center: mixHexColor(color, 0, 0.3),
  base: color,
  edge: mixHexColor(color, 255, 0.3),
});

const distancePointToSegment = (pointX: number, pointY: number,
  startX: number, startY: number, endX: number, endY: number): number => {
  const dx = endX - startX;
  const dy = endY - startY;
  const lengthSquared = dx * dx + dy * dy;
  const projection = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    ((pointX - startX) * dx + (pointY - startY) * dy) / lengthSquared));
  return Math.hypot(pointX - (startX + projection * dx),
    pointY - (startY + projection * dy));
};

const createBoardEdges = (mode: BoardMode, cellSize: number, inset: number): Edge[] =>
  getBoardEdges(mode).map((edge) => ({
    ...edge,
    startX: inset + edge.col * cellSize,
    startY: inset + edge.row * cellSize,
    endX: inset + (edge.col + (edge.type === 'h' ? 1 : 0)) * cellSize,
    endY: inset + (edge.row + (edge.type === 'v' ? 1 : 0)) * cellSize,
  }));

const findBoardEdge = (pointX: number, pointY: number, edges: Edge[], hitRadius: number): BoardHit => {
  let nearest: EdgeDistance | null = null;
  let second: EdgeDistance | null = null;
  for (const edge of edges) {
    const distance = distancePointToSegment(pointX, pointY,
      edge.startX, edge.startY, edge.endX, edge.endY);
    const candidate = { edge, distance };
    if (!nearest || distance < nearest.distance) {
      second = nearest;
      nearest = candidate;
    } else if (!second || distance < second.distance) {
      second = candidate;
    }
  }
  if (!nearest || nearest.distance > hitRadius) return { edge: null, nearest, second, result: 'too-far' };
  if (second && second.distance - nearest.distance <= AMBIGUITY_TOLERANCE) {
    return { edge: null, nearest, second, result: 'ambiguous' };
  }
  return { edge: nearest.edge, nearest, second, result: 'selected' };
};

const isEdgeSelected = (edge: Edge, horizontalLines: GameState['horizontalLines'],
  verticalLines: GameState['verticalLines']): boolean => edge.type === 'h'
  ? horizontalLines[edge.row][edge.col] !== false
  : verticalLines[edge.row][edge.col] !== false;

const isDrawnLine = (line: LineState): line is number => typeof line === 'number';

const getStartingPlayerIndex = (mode: StartingPlayerMode): number => {
  if (mode === 'player1') return 0;
  if (mode === 'player2') return 1;
  return Math.random() < 0.5 ? 0 : 1;
};

const CPU_DIFFICULTY_LABELS: Record<CpuDifficulty, string> = {
  easy: 'سهل',
  balanced: 'متوازن',
  expert: 'خبير',
};

// --- The Main Game Component (المكون الرئيسي للعبة) ---
interface GameProps {
  onBackToHome?: () => void;
  onOpenSettings?: () => void;
  paused?: boolean;
  player1CharacterId: CharacterId;
  player2CharacterId: CharacterId;
  boardMode: BoardMode;
  opponentMode: OpponentMode;
  cpuDifficulty: CpuDifficulty;
  startingPlayer: StartingPlayerMode;
  onGameEnd?: (
    players: Player[],
    endedEarly: boolean,
  ) => void;
}

export const Game: React.FC<GameProps> = ({ 
  onBackToHome, 
  onOpenSettings,
  paused = false,
  player1CharacterId,
  player2CharacterId,
  boardMode,
  opponentMode,
  cpuDifficulty,
  startingPlayer,
  onGameEnd
}) => {
  const { playClickSound, playBoxCompleteSound, playGameOverSound } = useAudioManager();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const player1Color = CHARACTERS[player1CharacterId].color;
  const player2Color = CHARACTERS[player2CharacterId].color;
  const completedSquareGradients = useMemo(() => [player1Color, player2Color]
    .map(createCompletedSquareGradient), [player1Color, player2Color]);
  const sidePanelWidth = Math.min(340, Math.max(228,
    Math.min(284, layout.width * 0.36) + Math.max(0, windowWidth - 900) * 0.15,
  ));
  const compactControls = (layout.height || windowHeight) < 600;
  const tightControls = (layout.height || windowHeight) < 380;
  const panelPadding = compactControls ? 8 : 18;
  const layoutGap = compactControls ? 8 : 24;
  const availableBoardWidth = Math.max(0, layout.width - 32 - layoutGap - sidePanelWidth - BOARD_TOUCH_PADDING * 2);
  const availableBoardHeight = Math.max(0, layout.height - 16 - BOARD_TOUCH_PADDING * 2);
  // Reserve enough room for the largest visible dot and edge before fitting square cells.
  const unconstrainedCellSize = Math.max(0, Math.floor(Math.min(
    availableBoardWidth / boardMode.columns,
    availableBoardHeight / boardMode.rows,
  )));
  const insetDotRadius = Math.max(4, Math.min(7, unconstrainedCellSize * 0.1));
  const insetEdgeThickness = Math.max(7, Math.min(13, unconstrainedCellSize * 0.16));
  const BOARD_INSET = Math.ceil(Math.max(insetDotRadius + 3, insetEdgeThickness / 2 + 3));
  const cellSize = Math.max(0, Math.floor(Math.min(
    (availableBoardWidth - BOARD_INSET * 2) / boardMode.columns,
    (availableBoardHeight - BOARD_INSET * 2) / boardMode.rows,
  )));
  const boardWidth = cellSize * boardMode.columns + BOARD_INSET * 2;
  const boardHeight = cellSize * boardMode.rows + BOARD_INSET * 2;
  const lineThickness = Math.max(7, Math.min(13, cellSize * 0.16));
  const dotRadius = Math.max(4, Math.min(7, cellSize * 0.1));
  const completedSquareBorderInset = Math.max(2, lineThickness * 0.45);
  const completedSquareBorderWidth = Math.max(2, lineThickness * 0.28);
  const EDGE_HIT_RADIUS = Math.min(30, Math.max(20, cellSize * 0.32));
  const boardEdges = useMemo(
    () => createBoardEdges(boardMode, cellSize, BOARD_INSET),
    [BOARD_INSET, boardMode, cellSize],
  );
  const controlHeight = layout.height || windowHeight;
  const controlGap = compactControls ? 6 : 12;
  const actionHeight = Math.max(44, Math.min(54, controlHeight * 0.12));

  
  // --- State Management (إدارة حالة اللعبة) ---
  const createInitialState = useCallback((): GameState => {
    const horizontalLines: LineState[][] = Array.from(
      { length: boardMode.rows + 1 },
      () => Array(boardMode.columns).fill(null),
    );
    const verticalLines: LineState[][] = Array.from(
      { length: boardMode.rows },
      () => Array(boardMode.columns + 1).fill(null),
    );
    getBoardEdges(boardMode).forEach((edge) => {
      if (edge.type === 'h') horizontalLines[edge.row][edge.col] = false;
      else verticalLines[edge.row][edge.col] = false;
    });

    return {
      players: createMatchPlayers({ player1: player1CharacterId, player2: player2CharacterId }, opponentMode),
      currentPlayer: getStartingPlayerIndex(startingPlayer),
      horizontalLines,
      verticalLines,
      boxes: Array.from(
        { length: boardMode.rows },
        () => Array(boardMode.columns).fill(null),
      ),
      gameOver: false,
      endedEarly: false,
      moveCount: 0,
      boxesCompletedLastMove: 0,
      lastMove: null,
    };
  }, [boardMode, opponentMode, player1CharacterId, player2CharacterId, startingPlayer]);

  const [gameState, setGameState] = useState<GameState>(() => createInitialState());
  const [isCpuThinking, setIsCpuThinking] = useState(false);
  const [leaveConfirmationOpen, setLeaveConfirmationOpen] = useState(false);
  const gameStateRef = useRef(gameState);
  const moveHandlerRef = useRef<(edge: BoardEdge) => void>(() => undefined);
  const cpuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gameSessionRef = useRef(0);
  const pausedRef = useRef(paused);
  const gameEndNotifiedRef = useRef(false);
  const onGameEndRef = useRef(onGameEnd);
  const playGameOverSoundRef = useRef(playGameOverSound);

  pausedRef.current = paused || leaveConfirmationOpen;
  onGameEndRef.current = onGameEnd;
  playGameOverSoundRef.current = playGameOverSound;

  const cancelPendingTimers = useCallback(() => {
    if (cpuTimerRef.current) {
      clearTimeout(cpuTimerRef.current);
      cpuTimerRef.current = null;
    }
    if (resultTimerRef.current) {
      clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
  }, []);

  // --- Game Logic (منطق اللعبة) ---
  const handleLinePress = useCallback(({ type, row, col, key }: BoardEdge, fromCpu: boolean) => {
    const previous = gameStateRef.current;
    if (pausedRef.current || previous.gameOver) return;
    if (opponentMode === 'cpu' && (previous.currentPlayer === 1) !== fromCpu) return;

    const line = type === 'h' ? previous.horizontalLines[row]?.[col] : previous.verticalLines[row]?.[col];
    if (line !== false) return;

    const newHorizontalLines = previous.horizontalLines.map((lineRow) => [...lineRow]);
    const newVerticalLines = previous.verticalLines.map((lineRow) => [...lineRow]);
    const newBoxes = previous.boxes.map((boxRow) => [...boxRow]);
    const newPlayers = previous.players.map((player) => ({ ...player }));

    if (type === 'h') newHorizontalLines[row][col] = previous.currentPlayer;
    else newVerticalLines[row][col] = previous.currentPlayer;

    let boxesCompleted = 0;
    for (let boxRow = 0; boxRow < boardMode.rows; boxRow++) {
      for (let boxColumn = 0; boxColumn < boardMode.columns; boxColumn++) {
        if (!isPlayableBox(boardMode, boxRow, boxColumn)) continue;
        if (
          newBoxes[boxRow][boxColumn] === null
          && isDrawnLine(newHorizontalLines[boxRow][boxColumn])
          && isDrawnLine(newHorizontalLines[boxRow + 1][boxColumn])
          && isDrawnLine(newVerticalLines[boxRow][boxColumn])
          && isDrawnLine(newVerticalLines[boxRow][boxColumn + 1])
        ) {
          newBoxes[boxRow][boxColumn] = previous.currentPlayer;
          boxesCompleted++;
        }
      }
    }

    let nextPlayer = previous.currentPlayer;
    if (boxesCompleted > 0) {
      newPlayers[previous.currentPlayer].score += boxesCompleted;
    } else {
      nextPlayer = (previous.currentPlayer + 1) % previous.players.length;
    }

    const completedBoxes = newPlayers.reduce((total, player) => total + player.score, 0);
    const remainingBoxes = boardMode.boxCount - completedBoxes;
    const scoreDifference = Math.abs(newPlayers[0].score - newPlayers[1].score);
    const fullBoardComplete = completedBoxes === boardMode.boxCount;
    const endedEarly = boxesCompleted > 0
      && !fullBoardComplete
      && scoreDifference > remainingBoxes;

    const nextState: GameState = {
      ...previous,
      players: newPlayers,
      currentPlayer: nextPlayer,
      horizontalLines: newHorizontalLines,
      verticalLines: newVerticalLines,
      boxes: newBoxes,
      gameOver: fullBoardComplete || endedEarly,
      endedEarly,
      moveCount: previous.moveCount + 1,
      boxesCompletedLastMove: boxesCompleted,
      lastMove: { edgeId: key, playerIndex: previous.currentPlayer },
    };
    gameStateRef.current = nextState;
    setGameState(nextState);
    playClickSound();
    if (boxesCompleted > 0) playBoxCompleteSound();
  }, [boardMode, opponentMode, playBoxCompleteSound, playClickSound]);

  moveHandlerRef.current = (edge) => handleLinePress(edge, true);

  const humanInputLocked = paused || leaveConfirmationOpen || gameState.gameOver
    || (opponentMode === 'cpu' && gameState.currentPlayer === 1)
    || isCpuThinking;

  // دالة لمعالجة اللمس على اللوحة
  const handleBoardTouch = (event: any) => {
    if (pausedRef.current || humanInputLocked) return;
    const { locationX, locationY } = event.nativeEvent;
    if (!Number.isFinite(locationX) || !Number.isFinite(locationY)) return;
    const hit = findBoardEdge(locationX, locationY, boardEdges, EDGE_HIT_RADIUS);
    const alreadySelected = hit.edge && isEdgeSelected(
      hit.edge,
      gameStateRef.current.horizontalLines,
      gameStateRef.current.verticalLines,
    );
    if (hit.edge && !alreadySelected) {
      handleLinePress(hit.edge, false);
    }
  };

  useEffect(() => {
    if (!gameState.gameOver || gameEndNotifiedRef.current) return;
    gameEndNotifiedRef.current = true;
    playGameOverSoundRef.current();
    const session = gameSessionRef.current;
    const finalPlayers = gameStateRef.current.players.map((player) => ({ ...player }));
    const endedEarly = gameStateRef.current.endedEarly;
    resultTimerRef.current = setTimeout(() => {
      if (gameSessionRef.current !== session) return;
      onGameEndRef.current?.(finalPlayers, endedEarly);
    }, RESULT_DELAY);
  }, [gameState.gameOver]);

  useEffect(() => {
    if (
      paused || leaveConfirmationOpen
      || opponentMode !== 'cpu'
      || gameState.gameOver
      || gameState.currentPlayer !== 1
    ) {
      setIsCpuThinking(false);
      return;
    }

    setIsCpuThinking(true);
    let active = true;
    const session = gameSessionRef.current;
    const delay = getCpuMoveDelay(
      cpuDifficulty,
      gameState.boxesCompletedLastMove > 0,
    );
    cpuTimerRef.current = setTimeout(() => {
      if (!active || pausedRef.current || gameSessionRef.current !== session) return;
      cpuTimerRef.current = null;
      const latestState = gameStateRef.current;
      if (latestState.gameOver || latestState.currentPlayer !== 1) return;
      const edge = chooseCpuMove(boardMode, latestState, cpuDifficulty);
      if (edge) {
        moveHandlerRef.current(edge);
      } else {
        const finishedState = {
          ...latestState,
          gameOver: true,
          endedEarly: false,
        };
        gameStateRef.current = finishedState;
        setGameState(finishedState);
      }
      setIsCpuThinking(false);
    }, delay);

    return () => {
      active = false;
      if (cpuTimerRef.current) {
        clearTimeout(cpuTimerRef.current);
        cpuTimerRef.current = null;
      }
    };
  }, [
    boardMode,
    cpuDifficulty,
    gameState.boxesCompletedLastMove,
    gameState.currentPlayer,
    gameState.gameOver,
    gameState.moveCount,
    opponentMode,
    paused,
    leaveConfirmationOpen,
  ]);

  useEffect(() => () => {
    gameSessionRef.current++;
    cancelPendingTimers();
  }, [cancelPendingTimers]);

  const resetGame = () => {
    if (pausedRef.current) return;
    gameSessionRef.current++;
    cancelPendingTimers();
    gameEndNotifiedRef.current = false;
    setIsCpuThinking(false);
    const initialState = createInitialState();
    gameStateRef.current = initialState;
    setGameState(initialState);
  };

  const leaveGame = useCallback(() => {
    pausedRef.current = true;
    gameSessionRef.current++;
    cancelPendingTimers();
    onBackToHome?.();
  }, [cancelPendingTimers, onBackToHome]);

  const handleBackToHome = useCallback(() => {
    if (pausedRef.current || !onBackToHome) return;
    const latestState = gameStateRef.current;
    if (latestState.moveCount === 0 || latestState.gameOver) {
      leaveGame();
      return;
    }
    // Block input immediately, including an already queued computer move.
    pausedRef.current = true;
    cancelPendingTimers();
    setLeaveConfirmationOpen(true);
  }, [cancelPendingTimers, leaveGame, onBackToHome]);

  const cancelLeaving = () => {
    pausedRef.current = paused;
    setLeaveConfirmationOpen(false);
  };

  useEffect(() => {
    if (!onBackToHome || paused) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBackToHome();
      return true;
    });
    return () => subscription.remove();
  }, [handleBackToHome, onBackToHome, paused]);

  const handleOpenSettings = () => {
    if (pausedRef.current || gameStateRef.current.gameOver || !onOpenSettings) return;
    // Block queued input and CPU callbacks before the parent's next render.
    pausedRef.current = true;
    if (cpuTimerRef.current) {
      clearTimeout(cpuTimerRef.current);
      cpuTimerRef.current = null;
    }
    onOpenSettings();
  };

  const requestResetGame = () => {
    const hasProgress = gameState.horizontalLines.some((row) => row.some(isDrawnLine))
      || gameState.verticalLines.some((row) => row.some(isDrawnLine));

    if (!hasProgress || gameState.gameOver) {
      resetGame();
      return;
    }

    if (Platform.OS === 'web') {
      if (globalThis.confirm('بدء لعبة جديدة؟ سيتم حذف تقدم المباراة الحالية.')) resetGame();
      return;
    }

    Alert.alert(
      'بدء لعبة جديدة',
      'سيتم حذف تقدم المباراة الحالية.',
      [
        { text: 'إلغاء', style: 'cancel' },
        { text: 'بدء جديد', style: 'destructive', onPress: resetGame },
      ],
    );
  };

  // --- Rendering Logic (منطق العرض) ---
  const dots: { id: string; cx: number; cy: number }[] = [];
  const dotMap = new Map<string, { id: string; cx: number; cy: number }>();
  boardEdges.forEach((edge) => {
    const points = edge.type === 'h'
      ? [[edge.row, edge.col], [edge.row, edge.col + 1]]
      : [[edge.row, edge.col], [edge.row + 1, edge.col]];
    points.forEach(([row, col]) => {
      const id = `d-${row}-${col}`;
      dotMap.set(id, {
        id,
        cx: BOARD_INSET + col * cellSize,
        cy: BOARD_INSET + row * cellSize,
      });
    });
  });
  dots.push(...dotMap.values());
  const completedSquares: { id: string; row: number; col: number; playerIndex: number }[] = [];
  gameState.boxes.forEach((row, rowIndex) => row.forEach((playerIndex, colIndex) => {
    if (playerIndex !== null) {
      completedSquares.push({
        id: `b-${rowIndex}-${colIndex}`,
        row: rowIndex,
        col: colIndex,
        playerIndex,
      });
    }
  }));
  const skinInset = dotRadius * 0.8;
  const skinLength = Math.max(0, cellSize - 2 * skinInset);
  const flashInset = lineThickness / 2;
  const isCpuTurn = opponentMode === 'cpu' && gameState.currentPlayer === 1;
  const boardSummary = opponentMode === 'cpu'
    ? `${boardMode.name} · ${boardMode.boxCount} مربع · ${CPU_DIFFICULTY_LABELS[cpuDifficulty]}`
    : `${boardMode.name} · ${boardMode.boxCount} مربع`;

  return (
    <SafeAreaView style={[styles.safeArea, { paddingRight: Math.max(28, Math.min(32, windowWidth * 0.035)) }]}>
    <View style={[styles.screen, { gap: layoutGap }]} onLayout={(event) => {
      const { width, height } = event.nativeEvent.layout;
      setLayout((previous) => previous.width === width && previous.height === height
        ? previous : { width, height });
    }}>
      {/* لوحة اللعب */}
      <View style={[styles.boardArea, { width: boardWidth + BOARD_TOUCH_PADDING * 2 }]}>
        <View style={[styles.boardContainer, {
          display: cellSize > 0 ? 'flex' : 'none',
          width: boardWidth + BOARD_TOUCH_PADDING * 2,
          height: boardHeight + BOARD_TOUCH_PADDING * 2,
          padding: BOARD_TOUCH_PADDING,
        }]}>
          <View
            collapsable={false}
            style={[styles.boardSurface, { width: boardWidth, height: boardHeight }]}
          >
          <Svg pointerEvents="none" width={boardWidth} height={boardHeight} style={styles.boardSvg}>
          <Defs>
            {skinLength > 0 && <EdgeSkinDefinitions length={skinLength} thickness={lineThickness} />}
            {completedSquareGradients.map((gradient, playerIndex) => (
              <RadialGradient
                key={`completed-square-gradient-${playerIndex}`}
                id={`completed-square-gradient-${playerIndex}`}
                cx="50%"
                cy="50%"
                r="72%"
                fx="50%"
                fy="50%"
              >
                <Stop offset="0%" stopColor={gradient.center} stopOpacity={1} />
                <Stop offset="60%" stopColor={gradient.base} stopOpacity={1} />
                <Stop offset="100%" stopColor={gradient.edge} stopOpacity={1} />
              </RadialGradient>
            ))}
          </Defs>

          <Rect
            pointerEvents="none"
            x={0}
            y={0}
            width={boardWidth}
            height={boardHeight}
            fill={COLORS.board}
          />

          {/* رسم المربعات المكتملة */}
          {completedSquares.map((square) => (
            <Rect
              key={`${square.id}-fill`}
              pointerEvents="none"
              x={BOARD_INSET + square.col * cellSize}
              y={BOARD_INSET + square.row * cellSize}
              width={cellSize}
              height={cellSize}
              fill={`url(#completed-square-gradient-${square.playerIndex})`}
              fillOpacity={1}
            />
          ))}

          {/* إبراز خفيف داخل المربعات المكتملة، أسفل الحواف الأصلية. */}
          {completedSquares.map((square) => (
            <Rect
              key={`${square.id}-highlight`}
              pointerEvents="none"
              x={BOARD_INSET + square.col * cellSize + completedSquareBorderInset}
              y={BOARD_INSET + square.row * cellSize + completedSquareBorderInset}
              width={Math.max(0, cellSize - completedSquareBorderInset * 2)}
              height={Math.max(0, cellSize - completedSquareBorderInset * 2)}
              fill="none"
              stroke={completedSquareGradients[square.playerIndex].edge}
              strokeWidth={completedSquareBorderWidth}
              strokeOpacity={1}
            />
          ))}

          {/* Unselected edges sit below the skins and the dots. */}
          {gameState.horizontalLines.map((row, r) => {
            return row.map((drawn, c) => {
              return drawn === false ? (
                <Line
                  key={`h-${r}-${c}`}
                  pointerEvents="none"
                  x1={BOARD_INSET + c * cellSize}
                  y1={BOARD_INSET + r * cellSize}
                  x2={BOARD_INSET + (c + 1) * cellSize}
                  y2={BOARD_INSET + r * cellSize}
                  stroke={COLORS.neutralLine}
                  strokeWidth={lineThickness}
                  strokeLinecap="round"
                />
              ) : null;
            });
          })}

          {gameState.verticalLines.map((row, r) => {
            return row.map((drawn, c) => {
              return drawn === false ? (
                <Line
                  key={`v-${r}-${c}`}
                  pointerEvents="none"
                  x1={BOARD_INSET + c * cellSize}
                  y1={BOARD_INSET + r * cellSize}
                  x2={BOARD_INSET + c * cellSize}
                  y2={BOARD_INSET + (r + 1) * cellSize}
                  stroke={COLORS.neutralLine}
                  strokeWidth={lineThickness}
                  strokeLinecap="round"
                />
              ) : null;
            });
          })}
          {skinLength > 0 && boardEdges.map(({ type, key, row, col, startX, startY }) => {
            const owner = (type === 'h' ? gameState.horizontalLines : gameState.verticalLines)[row][col];
            if (!isDrawnLine(owner)) return null;
            return (
              <G key={key} transform={`translate(${startX} ${startY}) rotate(${type === 'v' ? 90 : 0})`}>
                {key === gameState.lastMove?.edgeId && (
                  <Rect x={skinInset - 1.5} y={-lineThickness / 2 - 1.5}
                    width={skinLength + 3} height={lineThickness + 3} rx={2}
                    fill="none" stroke={COLORS.text} strokeWidth={1.25} />
                )}
                <Use href={`#skin-${gameState.players[owner].characterId}`} x={skinInset} y={-lineThickness / 2} />
              </G>
            );
          })}

          {/* رسم النقاط */}
          {dots.map(dot => (
            <Circle key={dot.id} pointerEvents="none" cx={dot.cx} cy={dot.cy} r={dotRadius} fill={COLORS.text} />
          ))}
        </Svg>
          {completedSquares.map((square) => (
            <BoxClosureFlash
              key={`${gameSessionRef.current}-${square.id}`}
              x={BOARD_INSET + square.col * cellSize + flashInset}
              y={BOARD_INSET + square.row * cellSize + flashInset}
              size={Math.max(0, cellSize - flashInset * 2)}
              color={completedSquareGradients[square.playerIndex].edge}
              paused={paused || leaveConfirmationOpen}
            />
          ))}
          <Pressable
            {...(Platform.OS === 'web' ? { delayPressIn: 0 } : {})}
            onPressIn={handleBoardTouch}
            disabled={humanInputLocked}
            style={[styles.boardTouchOverlay, { width: boardWidth, height: boardHeight }]}
          />
          </View>
        </View>
      </View>

      <View style={[styles.sidePanel, { width: sidePanelWidth, gap: controlGap, padding: panelPadding }]}>
        <Text style={[styles.boardSummary, compactControls && styles.compactSummary]} numberOfLines={2}>{boardSummary}</Text>
        <View style={[styles.playersInfo, { gap: controlGap }]}>
          {gameState.players.map((player, index) => {
            const character = CHARACTERS[player.characterId];
            const active = gameState.currentPlayer === index;
            let status = 'في الانتظار';
            if (gameState.gameOver) status = 'انتهت المباراة';
            else if (active) {
              status = paused || leaveConfirmationOpen ? 'متوقفة مؤقتاً'
                : isCpuTurn ? '◀ الهاتف يفكر...' : '◀ الدور الحالي';
            }
            return (
              <View key={player.id} accessible accessibilityLabel={`${player.name}، ${character.name}، ${player.score} نقطة، ${status}`} style={[
                styles.playerCard,
                tightControls && styles.compactPlayerCard,
                {
                  borderColor: active ? character.color : '#334155',
                  backgroundColor: active ? character.color + '18' : COLORS.board,
                },
              ]}>
                <Image source={character.faceImage} style={[styles.playerFace, tightControls && styles.compactFace]} resizeMode="contain" accessible={false} />
                <View style={styles.playerIdentity}>
                  <Text style={styles.playerName}>{character.name}</Text>
                  <Text style={styles.playerRole}>{player.name}</Text>
                  <Text style={styles.playerStatus} accessibilityLiveRegion="polite">{status}</Text>
                </View>
                <View style={styles.scoreInfo}>
                  <Text style={[styles.playerScore, compactControls && styles.compactScore]}>{player.score}</Text>
                  <Text style={styles.scoreLabel}>نقطة</Text>
                </View>
              </View>
            );
          })}
        </View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="إعادة المباراة" style={[styles.resetButton, { minHeight: actionHeight }]} onPress={requestResetGame}>
          <Text style={[styles.resetButtonText, compactControls && styles.compactActionText]}>إعادة المباراة</Text>
        </TouchableOpacity>
        <View style={styles.topActions}>
          {onBackToHome && (
            <TouchableOpacity
              style={styles.topActionButton}
              onPress={handleBackToHome}
              accessibilityRole="button"
              accessibilityLabel="العودة إلى الرئيسية"
            >
              <Text style={styles.topActionText}>⌂ الرئيسية</Text>
            </TouchableOpacity>
          )}
          {onOpenSettings && (
            <TouchableOpacity
              style={styles.topActionButton}
              onPress={handleOpenSettings}
              disabled={paused || gameState.gameOver}
              accessibilityRole="button"
              accessibilityLabel="فتح الإعدادات"
            >
              <Text style={styles.topActionText}>⚙ الإعدادات</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
    <Modal
      visible={leaveConfirmationOpen}
      transparent
      animationType="fade"
      supportedOrientations={['landscape-left', 'landscape-right']}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={cancelLeaving}
    >
      <View style={styles.confirmationBackdrop}>
        <View style={styles.confirmationCard} accessibilityViewIsModal>
          <Text style={styles.confirmationTitle} accessibilityRole="header">مغادرة المباراة؟</Text>
          <Text style={styles.confirmationMessage}>المباراة ما زالت جارية. إذا غادرت الآن، ستفقد تقدم هذه المباراة.</Text>
          <View style={styles.confirmationActions}>
            <TouchableOpacity accessibilityRole="button" style={[styles.confirmationButton, styles.stayButton]} onPress={cancelLeaving}>
              <Text style={styles.resetButtonText}>متابعة اللعب</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.confirmationButton, styles.leaveButton]} onPress={leaveGame}>
              <Text style={styles.resetButtonText}>مغادرة المباراة</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
    </SafeAreaView>
  );
};

// --- Styles (الأنماط) ---
const styles = StyleSheet.create({
  confirmationBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(3, 8, 22, 0.85)',
    padding: 20,
  },
  confirmationCard: {
    width: '100%',
    maxWidth: 440,
    padding: 22,
    gap: 16,
    borderRadius: 16,
    backgroundColor: COLORS.panel,
    borderWidth: 1,
    borderColor: COLORS.gold,
  },
  confirmationTitle: { color: COLORS.gold, fontSize: 22, fontWeight: '800', textAlign: 'right', writingDirection: 'rtl' },
  confirmationMessage: { color: COLORS.text, fontSize: 16, lineHeight: 25, textAlign: 'right', writingDirection: 'rtl' },
  confirmationActions: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 12 },
  confirmationButton: { flexGrow: 1, minHeight: 48, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stayButton: { backgroundColor: COLORS.emerald },
  leaveButton: { backgroundColor: COLORS.danger },
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  screen: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
    direction: 'ltr',
  },
  boardArea: {
    flexShrink: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidePanel: {
    flexShrink: 0,
    alignSelf: 'center',
    backgroundColor: COLORS.panel,
    borderColor: '#2B354D',
    borderWidth: 1,
    borderRadius: 16,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 16,
    elevation: 5,
  },
  topActions: {
    flexDirection: 'row-reverse',
    gap: 8,
  },
  topActionButton: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.board,
    borderColor: COLORS.neutralLine,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 6,
  },
  topActionText: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    writingDirection: 'rtl',
  },
  compactSummary: { fontSize: 12, lineHeight: 18 },
  boardSummary: {
    color: COLORS.gold,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'center',
    writingDirection: 'rtl',
  },
  playersInfo: {
    gap: 8,
  },
  playerCard: {
    minHeight: 96,
    flexDirection: 'row-reverse',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.board,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 2,
  },
  compactPlayerCard: { minHeight: 68, paddingHorizontal: 6, paddingVertical: 4, gap: 5 },
  playerFace: { width: 64, height: 72 },
  compactFace: { width: 46, height: 52 },
  playerIdentity: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-end',
  },
  playerName: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '800',
    color: COLORS.text,
    writingDirection: 'rtl',
  },
  playerScore: {
    fontSize: 40,
    fontWeight: '800',
    textAlign: 'center',
    color: COLORS.text,
  },
  playerRole: { fontSize: 12, lineHeight: 17, color: COLORS.mutedText, writingDirection: 'rtl' },
  playerStatus: { fontSize: 11, lineHeight: 16, color: COLORS.text, writingDirection: 'rtl' },
  scoreInfo: { minWidth: 30, alignItems: 'center' },
  scoreLabel: { fontSize: 11, lineHeight: 15, color: COLORS.mutedText, writingDirection: 'rtl' },
  compactScore: { fontSize: 26, lineHeight: 31 },
  boardContainer: {
    backgroundColor: COLORS.board,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#353941',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.24,
    shadowRadius: 10,
    elevation: 5,
  },
  boardSurface: {
    direction: 'ltr',
  },
  boardSvg: {
    overflow: 'visible',
  },
  boardTouchOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    zIndex: 1,
  },
  resetButton: {
    backgroundColor: COLORS.board,
    borderColor: COLORS.gold,
    borderWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  resetButtonText: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '700',
    writingDirection: 'rtl',
  },
  compactActionText: { fontSize: 14 },
});

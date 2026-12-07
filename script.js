const visionVersion = "0.10.22";
const visionModuleUrl = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${visionVersion}`;
const wasmUrl = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${visionVersion}/wasm`;
const modelUrl = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const winsNeeded = 3;
const gestureEmojis = {
  rock: "✊",
  paper: "✋",
  scissors: "✌️",
};

const video = document.querySelector("#camera");
const cameraFrame = document.querySelector("#camera-frame");
const cameraButton = document.querySelector("#camera-button");
const statusElement = document.querySelector("#status");
const playerScoreElement = document.querySelector("#player-score");
const computerScoreElement = document.querySelector("#computer-score");
const playerChoiceElement = document.querySelector("#player-choice");
const computerChoiceElement = document.querySelector("#computer-choice");
const playerChoiceNameElement = document.querySelector("#player-choice-name");
const computerChoiceNameElement = document.querySelector("#computer-choice-name");
const resetButton = document.querySelector("#reset-button");

let handLandmarker;
let cameraStream;
let animationFrameId;
let lastInferenceTime = 0;
let pendingGesture;
let pendingSince = 0;
let releaseSince = 0;
let roundLocked = true;
let playerScore = 0;
let computerScore = 0;
let gameOver = false;
let currentStatus = "";

function setStatus(message, tone = "") {
  if (currentStatus === message && statusElement.className === `status ${tone}`.trim()) return;
  currentStatus = message;
  statusElement.textContent = message;
  statusElement.className = `status ${tone}`.trim();
}

function classifyGesture(landmarks) {
  const fingerPairs = [[8, 6], [12, 10], [16, 14], [20, 18]];
  const extended = fingerPairs.map(([tip, joint]) => (
    landmarks[tip].y < landmarks[joint].y - 0.02
  ));

  if (extended.every((isExtended) => !isExtended)) return "rock";
  if (extended.every(Boolean)) return "paper";
  if (extended[0] && extended[1] && !extended[2] && !extended[3]) return "scissors";
  return null;
}

function getRoundWinner(playerMove, computerMove) {
  if (playerMove === computerMove) return "draw";
  if (
    (playerMove === "rock" && computerMove === "scissors")
    || (playerMove === "paper" && computerMove === "rock")
    || (playerMove === "scissors" && computerMove === "paper")
  ) {
    return "player";
  }
  return "computer";
}

function playRound(playerMove) {
  if (gameOver) return;

  const choices = Object.keys(gestureEmojis);
  const computerMove = choices[Math.floor(Math.random() * choices.length)];
  const winner = getRoundWinner(playerMove, computerMove);

  playerChoiceElement.textContent = gestureEmojis[playerMove];
  computerChoiceElement.textContent = gestureEmojis[computerMove];
  playerChoiceNameElement.textContent = playerMove;
  computerChoiceNameElement.textContent = computerMove;

  if (winner === "player") playerScore += 1;
  if (winner === "computer") computerScore += 1;

  playerScoreElement.textContent = playerScore;
  computerScoreElement.textContent = computerScore;

  if (playerScore === winsNeeded || computerScore === winsNeeded) {
    gameOver = true;
    setStatus(
      playerScore === winsNeeded ? "You won the match! Press Reset score to play again." : "Computer won the match! Press Reset score to play again.",
      playerScore === winsNeeded ? "success" : "",
    );
  } else if (winner === "draw") {
    setStatus("It's a draw! Relax your hand, then show your next sign.");
  } else if (winner === "player") {
    setStatus("You win this round! Relax your hand, then show your next sign.", "success");
  } else {
    setStatus("Computer wins this round. Relax your hand, then show your next sign.");
  }
}

function processGesture(gesture, timestamp) {
  if (gameOver) return;

  if (!gesture) {
    pendingGesture = undefined;
    pendingSince = 0;
    if (roundLocked) {
      if (!releaseSince) releaseSince = timestamp;
      if (timestamp - releaseSince >= 450) {
        roundLocked = false;
        releaseSince = 0;
        setStatus("Hand released. Show Rock, Paper, or Scissors.");
      }
    } else {
      releaseSince = 0;
      setStatus("Show Rock, Paper, or Scissors to the camera.");
    }
    return;
  }

  if (roundLocked) {
    releaseSince = 0;
    return;
  }

  if (gesture !== pendingGesture) {
    pendingGesture = gesture;
    pendingSince = timestamp;
    setStatus(`Hold ${gesture} steady...`);
    return;
  }

  if (timestamp - pendingSince >= 800) {
    pendingGesture = undefined;
    roundLocked = true;
    playRound(gesture);
  }
}

function detectFrame(timestamp) {
  if (!cameraStream) return;

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && timestamp - lastInferenceTime >= 60) {
    lastInferenceTime = timestamp;
    const result = handLandmarker.detectForVideo(video, timestamp);
    const gesture = result.landmarks?.[0] ? classifyGesture(result.landmarks[0]) : null;
    processGesture(gesture, timestamp);
  }

  animationFrameId = window.requestAnimationFrame(detectFrame);
}

function stopCamera(showStatus = true) {
  if (animationFrameId) window.cancelAnimationFrame(animationFrameId);
  animationFrameId = undefined;

  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = undefined;
  }

  if (handLandmarker) {
    handLandmarker.close();
    handLandmarker = undefined;
  }

  video.srcObject = null;
  cameraFrame.classList.remove("active");
  cameraButton.textContent = "Turn camera on";
  cameraButton.disabled = false;
  roundLocked = true;
  pendingGesture = undefined;

  if (showStatus) setStatus("Camera is off.");
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus("Camera access needs a secure browser page (HTTPS or localhost).", "error");
    return;
  }

  cameraButton.disabled = true;
  setStatus("Requesting camera permission...");

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user" },
    });
    video.srcObject = cameraStream;
    await video.play();
    cameraFrame.classList.add("active");
    setStatus("Loading the hand detector...");

    const { FilesetResolver, HandLandmarker } = await import(visionModuleUrl);
    const visionFiles = await FilesetResolver.forVisionTasks(wasmUrl);
    handLandmarker = await HandLandmarker.createFromOptions(visionFiles, {
      baseOptions: {
        modelAssetPath: modelUrl,
        delegate: "CPU",
      },
      runningMode: "VIDEO",
      numHands: 1,
    });

    cameraButton.disabled = false;
    cameraButton.textContent = "Turn camera off";
    roundLocked = true;
    releaseSince = 0;
    setStatus("Center one upright hand in the frame. Relax it briefly to begin.");
    lastInferenceTime = 0;
    animationFrameId = window.requestAnimationFrame(detectFrame);
  } catch (error) {
    console.error("Could not start the hand camera game.", error);
    const message = error.name === "NotAllowedError"
      ? "Camera permission was denied. Allow camera access, then try again."
      : error.name === "NotFoundError"
        ? "No camera was found on this device."
        : "Could not start the camera or load hand detection. Check your connection and try again.";
    stopCamera(false);
    setStatus(message, "error");
  }
}

function resetGame() {
  playerScore = 0;
  computerScore = 0;
  gameOver = false;
  roundLocked = true;
  pendingGesture = undefined;
  releaseSince = 0;

  playerScoreElement.textContent = "0";
  computerScoreElement.textContent = "0";
  playerChoiceElement.textContent = "✊";
  computerChoiceElement.textContent = "🤖";
  playerChoiceNameElement.textContent = "Ready";
  computerChoiceNameElement.textContent = "Ready";
  setStatus(
    cameraStream
      ? "Score reset. Relax your hand briefly to start the next round."
      : "Turn on the camera to start playing.",
  );
}

cameraButton.addEventListener("click", () => {
  if (cameraStream) {
    stopCamera();
  } else {
    startCamera();
  }
});

resetButton.addEventListener("click", resetGame);

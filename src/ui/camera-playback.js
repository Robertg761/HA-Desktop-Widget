/** Load playback on demand and share the current camera module with tiles and pins. */
import * as cameraOptions from '../camera-options.js';

// Non-camera pin windows only need the settings vocabulary.
let camera = cameraOptions;

let cameraPinSocket;

async function loadCameraPlayback(socket) {
  camera = await import('../camera.js');
  cameraPinSocket = socket;
}

export { camera, cameraPinSocket, loadCameraPlayback };

import { selectSubjectCandidate, poseToSubjectCandidate, faceToSubjectCandidate } from "./subject-tracking.js?v=3";
let faceDetector=null, poseLandmarker=null, busy=false, lastPoint=null;
self.onmessage=async(event)=>{
  const message=event.data||{};
  if(message.type==="init"){
    try{
      const vision=await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs");
      const fileset=await vision.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm");
      const poseOptions={baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"},runningMode:"VIDEO",numPoses:2,minPoseDetectionConfidence:.4,minPosePresenceConfidence:.4,minTrackingConfidence:.4};
      const faceOptions={baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"},runningMode:"VIDEO",minDetectionConfidence:.45};
      lastPoint=null;
      try{poseLandmarker=await vision.PoseLandmarker.createFromOptions(fileset,{...poseOptions,baseOptions:{...poseOptions.baseOptions,delegate:"GPU"}});}
      catch{poseLandmarker=await vision.PoseLandmarker.createFromOptions(fileset,poseOptions);}
      try{faceDetector=await vision.FaceDetector.createFromOptions(fileset,{...faceOptions,baseOptions:{...faceOptions.baseOptions,delegate:"GPU"}});}
      catch{faceDetector=await vision.FaceDetector.createFromOptions(fileset,faceOptions);}
      self.postMessage({type:"ready"});
    }catch(error){self.postMessage({type:"error",message:error?.message||"Could not load the on-device person tracking models."});}
    return;
  }
  if(message.type!=="frame"||!poseLandmarker||busy){message.bitmap?.close?.();return;}
  busy=true;
  const {index,timestamp,bitmap}=message;
  try{
    const timeMs=Math.round(timestamp*1000);
    const poses=poseLandmarker.detectForVideo(bitmap,timeMs);
    let candidates=(poses.landmarks||[]).map(p=>poseToSubjectCandidate(p)).filter(Boolean);
    let best=selectSubjectCandidate(candidates,lastPoint);
    if(!best&&faceDetector){
      const faces=faceDetector.detectForVideo(bitmap,timeMs);
      candidates=(faces.detections||[]).filter(d=>d.boundingBox).map(d=>faceToSubjectCandidate(d.boundingBox,bitmap.width,bitmap.height)).filter(Boolean);
      best=selectSubjectCandidate(candidates,lastPoint);
    }
    if(best)lastPoint={x:best.x,y:best.y};
    self.postMessage({type:"frame-result",index,point:best||null});
  }catch(error){self.postMessage({type:"error",message:error?.message||"Person tracking failed on a video frame."});}
  finally{bitmap?.close?.();busy=false;}
};

import { selectSubjectCandidate, poseToSubjectCandidate, faceToSubjectCandidate } from "./smart-frame-engine.js?v=1";
let faceDetector=null, poseLandmarker=null, visionApi=null, fileset=null, busy=false, lastPoint=null;
async function ensureFaceDetector(){
  if(faceDetector||!visionApi||!fileset)return;
  const options={baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"},runningMode:"VIDEO",minDetectionConfidence:.45};
  try{faceDetector=await visionApi.FaceDetector.createFromOptions(fileset,{...options,baseOptions:{...options.baseOptions,delegate:"GPU"}});}
  catch{faceDetector=await visionApi.FaceDetector.createFromOptions(fileset,options);}
}
self.onmessage=async(event)=>{
  const message=event.data||{};
  if(message.type==="init"){
    try{
      visionApi=await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs");
      fileset=await visionApi.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm");
      const options={baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"},runningMode:"VIDEO",numPoses:2,minPoseDetectionConfidence:.4,minPosePresenceConfidence:.4,minTrackingConfidence:.4};
      lastPoint=null;
      try{poseLandmarker=await visionApi.PoseLandmarker.createFromOptions(fileset,{...options,baseOptions:{...options.baseOptions,delegate:"GPU"}});}
      catch{try{poseLandmarker=await visionApi.PoseLandmarker.createFromOptions(fileset,options);}catch{poseLandmarker=null;}}
      if(!poseLandmarker)await ensureFaceDetector();
      if(!poseLandmarker&&!faceDetector)throw new Error("No supported on-device person detector could be loaded.");
      self.postMessage({type:"ready"});
    }catch(error){self.postMessage({type:"error",message:error?.message||"Could not load the on-device person tracking models."});}
    return;
  }
  if(message.type!=="frame"||(!poseLandmarker&&!faceDetector)||busy){message.bitmap?.close?.();return;}
  busy=true;
  const {index,timestamp,bitmap}=message;
  try{
    const timeMs=Math.round(timestamp*1000);
    let best=null;
    if(poseLandmarker){
      const poses=poseLandmarker.detectForVideo(bitmap,timeMs);
      const candidates=(poses.landmarks||[]).map(p=>poseToSubjectCandidate(p)).filter(Boolean);
      best=selectSubjectCandidate(candidates,lastPoint);
    }
    if(!best){
      await ensureFaceDetector();
      if(faceDetector){
        const faces=faceDetector.detectForVideo(bitmap,timeMs);
        const candidates=(faces.detections||[]).filter(d=>d.boundingBox).map(d=>faceToSubjectCandidate(d.boundingBox,bitmap.width,bitmap.height)).filter(Boolean);
        best=selectSubjectCandidate(candidates,lastPoint);
      }
    }
    if(best)lastPoint={x:best.x,y:best.y};
    self.postMessage({type:"frame-result",index,point:best||null});
  }catch(error){self.postMessage({type:"error",message:error?.message||"Person tracking failed on a video frame."});}
  finally{bitmap?.close?.();busy=false;}
};

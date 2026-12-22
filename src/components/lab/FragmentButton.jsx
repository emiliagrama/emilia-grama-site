import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three";
import "../../styles/fragmentButton.css";

const MODEL = "/models/fragment-eruption.glb";
const DEBRIS = "/models/fragment-debris.json";
const POSTER = "/models/fragment-eruption-poster.webp";
const SHATTERED_TIME = 1.15;

// Small procedural reflection studio. The panels reflect in the metal but
// never appear in the visible scene.
function MetalStudio() {
  const { gl, scene, invalidate } = useThree();

  useLayoutEffect(() => {
    const studio = new THREE.Scene();
    studio.background = new THREE.Color(0.15, 0.15, 0.15);

    const panels = [
      { position: [-2, 5.5, 1], size: [5, 0.85], color: [7, 7, 7] },
      { position: [-3, 2.2, 5], size: [1.2, 4], color: [4, 4.1, 4.2] },
      { position: [1, 4, -3], size: [4, 0.95], color: [8, 8, 8] },
      { position: [5, 2.8, 0.5], size: [0.85, 3.5], color: [5, 5, 5] },
      { position: [0, 6.5, 0.5], size: [4, 4], color: [1.1, 1.1, 1.1] },
      { position: [-3.6, 5.5, -10], size: [7, 3], color: [0.9, 1.2, 2.5] },
    ];

    for (const { position, size, color } of panels) {
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(...size),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(...color),
          side: THREE.DoubleSide,
          toneMapped: false,
        })
      );
      panel.position.set(...position);
      panel.lookAt(0, 0, 0);
      studio.add(panel);
    }

    const generator = new THREE.PMREMGenerator(gl);
    let target;
    try {
      target = generator.fromScene(studio, 0.025);
    } finally {
      studio.traverse((object) => {
        if (object.isMesh) {
          object.geometry.dispose();
          object.material.dispose();
        }
      });
      generator.dispose();
    }

    const previousEnvironment = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    scene.environment = target.texture;
    scene.environmentIntensity = 1;
    invalidate();

    return () => {
      scene.environment = previousEnvironment;
      scene.environmentIntensity = previousIntensity;
      target.dispose();
      invalidate();
    };
  }, [gl, scene, invalidate]);

  return null;
}

function CameraFit() {
  const { camera, size, invalidate } = useThree();

  useLayoutEffect(() => {
    const wide = size.width >= 700;
    const offset = wide ? 0.25 : 0;

    camera.position.set(3.6, 8.5 - offset, 10);
    camera.lookAt(0, 0.85 - offset, 0);

    camera.zoom = Math.min(
      size.width / 7.3,
      size.height / (wide ? 5.6 : 4.55)
    );

    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, invalidate]);

  return null;
}

// The fine chips share just eight shapes. Instancing keeps thousands of
// visible fragments from becoming thousands of WebGL draw calls.
function makeDebris(data, object) {
  const group = new THREE.Group();
  const buckets = Array.from({ length: 8 }, () => []);
  const prototypes = new Map();

  object.traverse((node) => {
    const match = node.name.match(/^ChipPrototype_(\d+)$/);
    if (!match) return;
    let mesh = node.isMesh ? node : null;
    if (!mesh) node.traverse((child) => { if (!mesh && child.isMesh) mesh = child; });
    if (mesh) prototypes.set(Number(match[1]), mesh);
    node.visible = false;
  });

  for (const item of data) {
    buckets[item.g].push({
      start: new THREE.Vector3(...item.s),
      end: new THREE.Vector3(...item.p),
      size: item.r,
      rotation: new THREE.Quaternion(...item.q).normalize(),
    });
  }

  const systems = buckets.map((items, index) => {
    const proto = prototypes.get(index);
    if (!proto) throw new Error(`Missing chip prototype ${index}`);
    const mesh = new THREE.InstancedMesh(proto.geometry, proto.material, items.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, items };
  });

  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const identity = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  const smooth = (t) => {
    t = THREE.MathUtils.clamp(t, 0, 1);
    return t * t * (3 - 2 * t);
  };

  function update(seconds) {
    const frame = 1 + seconds * 30;
    let progress = 0;
    let growth = 0;

    // Fast outward impulse, suspended burst, then reconstruction.
    if (frame > 5 && frame <= 12) {
      const t = smooth((frame - 5) / 7);
      progress = 0.73 * t;
      growth = 0.9 * t;
    } else if (frame > 12 && frame <= 26) {
      const t = smooth((frame - 12) / 14);
      progress = 0.73 + 0.27 * t;
      growth = 0.9 + 0.1 * t;
    } else if (frame > 26 && frame <= 43) {
      progress = growth = 1;
    } else if (frame > 43 && frame <= 66) {
      const t = smooth((frame - 43) / 23);
      progress = 1 - 0.9 * t;
      growth = 1 - 0.7 * t;
    } else if (frame > 66 && frame < 81) {
      const t = 1 - smooth((frame - 66) / 15);
      progress = 0.1 * t;
      growth = 0.3 * t;
    }

    for (const { mesh, items } of systems) {
      mesh.visible = growth > 0.001;
      if (!mesh.visible) continue;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        position.lerpVectors(item.start, item.end, progress);
        rotation.copy(identity).slerp(item.rotation, progress);
        scale.setScalar(item.size * growth);
        matrix.compose(position, rotation, scale);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  return { group, update, dispose: () => systems.forEach(({ mesh }) => mesh.dispose()) };
}

function FragmentEngraving({ meshRef }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;

    const ctx = canvas.getContext("2d");

    ctx.font = "500 46px Arial";
    ctx.fillStyle = "#bdc7d3";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("F R A G M E N T", 256, 64);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    return texture;
  }, []);

  useEffect(() => {
    return () => texture.dispose();
  }, [texture]);

  return (
    <mesh
      ref={meshRef}
      position={[0, 0.275, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
    >
      <planeGeometry args={[2.3, 0.575]} />

      <meshBasicMaterial
        map={texture}
        transparent
        opacity={0.95}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  );
}

function FragmentModel({ activation, reducedMotion, onReady, onDone }) {
  const gltf = useLoader(GLTFLoader, MODEL);
  const debrisText = useLoader(THREE.FileLoader, DEBRIS);
  const object = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const debrisData = useMemo(() => JSON.parse(debrisText), [debrisText]);
  const particles = useMemo(() => makeDebris(debrisData, object), [debrisData, object]);
  const { invalidate } = useThree();
  const playback = useRef(null);
  const running = useRef(false);
  const lastActivation = useRef(0);
  const engravingRef = useRef(null);

  const plumes = useMemo(() => {
    const nodes = [];
    object.traverse((node) => {
      if (/^Obsidian_plume/.test(node.name) || /^Obsidian plume/.test(node.name)) nodes.push(node);
    });
    return nodes;
  }, [object]);

  const syncPose = useCallback((time) => {
    for (const node of plumes) {
      node.visible = node.scale.lengthSq() > 0.0003;
    }

    particles.update(time);

    if (engravingRef.current) {
      engravingRef.current.visible =
        time <= 0.1 || time >= 2.7;
    }
  }, [plumes, particles]);

  useLayoutEffect(() => {
    const clip = gltf.animations.find((item) => item.name === "Fragment");
    if (!clip) throw new Error("Missing Fragment animation in the model.");

    const mixer = new THREE.AnimationMixer(object);
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.reset().play();
    mixer.update(0);
    action.paused = true;

    const finish = () => {
      running.current = false;
      syncPose(0);
      onDone();
      invalidate();
    };

    mixer.addEventListener("finished", finish);
    playback.current = { mixer, action };
    running.current = false;
    lastActivation.current = 0;
    syncPose(0);
    invalidate();
    onReady();

    return () => {
      running.current = false;
      mixer.removeEventListener("finished", finish);
      mixer.stopAllAction();
      mixer.uncacheRoot(object);
      playback.current = null;
    };
  }, [gltf.animations, object, onReady, onDone, syncPose, invalidate]);

  useEffect(() => () => particles.dispose(), [particles]);

  useEffect(() => {
    if (!activation || lastActivation.current === activation || !playback.current) return;
    lastActivation.current = activation;
    const { mixer, action } = playback.current;
    action.reset().play();
    mixer.update(0);

    if (reducedMotion) {
      const time = activation % 2 ? SHATTERED_TIME : 0;
      mixer.setTime(time);
      action.paused = true;
      syncPose(time);
      onDone();
    } else {
      running.current = true;
    }

    invalidate();
  }, [activation, reducedMotion, onDone, syncPose, invalidate]);

  useFrame((_, delta) => {
    if (!running.current || !playback.current) return;
    const { mixer, action } = playback.current;
    mixer.update(Math.min(delta, 0.05));
    syncPose(action.time);
    if (running.current) invalidate();
  });

  return (
    <>
      <group dispose={null}>
        <primitive object={object} />
        <primitive object={particles.group} />
      </group>

      <FragmentEngraving meshRef={engravingRef} />
    </>
  );
}

function Floor() {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.267, 0]}>
      <planeGeometry args={[100, 100]} />
      <meshPhysicalMaterial color="#030304" roughness={1} metalness={0} specularIntensity={0} />
    </mesh>
  );
}

class FragmentErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error("Fragment model:", error);
    this.props.onError();
  }

  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

export default function FragmentButton() {
  const stageRef = useRef(null);
  const [entered, setEntered] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [activation, setActivation] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (!("IntersectionObserver" in window)) {
      setEntered(true);
      return;
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setEntered(true);
        observer.disconnect();
      }
    }, { rootMargin: "250px 0px" });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (
      !ready ||
      failed ||
      reducedMotion ||
      activation !== 0 ||
      playing
    ) return;

    const stage = stageRef.current;
    if (!stage) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          observer.disconnect();
          setPlaying(true);
          setActivation(1);
        }
      },
      { threshold: 0.6 }
    );

    observer.observe(stage);

    return () => observer.disconnect();
  }, [ready, failed, reducedMotion, activation, playing]);

  const onReady = useCallback(() => setReady(true), []);
  const onDone = useCallback(() => setPlaying(false), []);
  const onError = useCallback(() => {
    setFailed(true);
    setReady(false);
    setPlaying(false);
  }, []);

  const activate = () => {
    if (!ready || playing || failed) return;
    setPlaying(true);
    setActivation((current) => current + 1);
  };

  const isShattered = reducedMotion && activation % 2 === 1;
  const label = failed
    ? "3D preview unavailable"
    : !ready
      ? "Loading Fragment"
      : playing
        ? "Fragmenting"
        : isShattered
          ? "Click to reassemble"
          : "Click to fracture";

  return (
    <div className="fragmentExperiment" ref={stageRef}>
      <img
        className={`fragmentExperiment__poster ${ready && !failed ? "is-hidden" : ""}`}
        src={POSTER}
        alt=""
        loading="lazy"
        decoding="async"
      />
      {entered && !failed && (
        <div className="fragmentExperiment__canvas" aria-hidden="true">
          <FragmentErrorBoundary onError={onError}>
            <Canvas
              orthographic
              frameloop="demand"
              dpr={[1, 1.5]}
              camera={{ position: [3.6, 3.5, 10], near: 0.1, far: 100 }}
              gl={{ antialias: true, alpha: true, toneMappingExposure: 1.05 }}
            >
              <CameraFit />
              <MetalStudio />
              <Floor />
              <Suspense fallback={null}>
                <FragmentModel
                  activation={activation}
                  reducedMotion={reducedMotion}
                  onReady={onReady}
                  onDone={onDone}
                />
              </Suspense>
            </Canvas>
          </FragmentErrorBoundary>
        </div>
      )}
      <button
        type="button"
        className="fragmentExperiment__trigger"
        aria-label={isShattered ? "Reassemble Fragment" : "Activate Fragment"}
        aria-disabled={!ready || playing || failed}
        onClick={activate}
      >
        <span className="fragmentExperiment__hint" aria-live="polite">
          {label}
        </span>
      </button>
    </div>
  );
}

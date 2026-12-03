import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeElements } from '@react-three/fiber';
import { HorizontalBlurShader } from 'three/examples/jsm/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/examples/jsm/shaders/VerticalBlurShader.js';

type Props = Omit<ThreeElements['group'], 'scale'> & {
  scale?: number | [number, number];
  frames?: number;
  opacity?: number;
  blur?: number;
  near?: number;
  far?: number;
  resolution?: number;
  smooth?: boolean;
  color?: THREE.ColorRepresentation;
  depthWrite?: boolean;
};

/**
 * Interior contact shadows: the same technique and output as drei's <ContactShadows>
 * (depth pass from below, two blur passes), with two resource fixes measured in
 * Assignment 06:
 * - drei memoises its render targets on the `scale` array's identity, so every re-render
 *   of a room passing `scale={[x, z]}` allocated two new 1024² render targets;
 * - drei never disposes them, so each interior visit left them on the GPU.
 * Here resources depend on the numeric size only and are disposed on unmount.
 */
export function ContactShadows({
  scale = 10,
  frames = Infinity,
  opacity = 1,
  blur = 1,
  near = 0,
  far = 10,
  resolution = 512,
  smooth = true,
  color = '#000000',
  depthWrite = false,
  ...props
}: Props) {
  const ref = useRef<THREE.Group>(null);
  const shadowCamera = useRef<THREE.OrthographicCamera>(null);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const width = Array.isArray(scale) ? scale[0] : scale || 1;
  const height = Array.isArray(scale) ? scale[1] : scale || 1;
  const colorKey = new THREE.Color(color).getHex();

  const res = useMemo(() => {
    const renderTarget = new THREE.WebGLRenderTarget(resolution, resolution);
    const renderTargetBlur = new THREE.WebGLRenderTarget(resolution, resolution);
    renderTargetBlur.texture.generateMipmaps = renderTarget.texture.generateMipmaps = false;
    const planeGeometry = new THREE.PlaneGeometry(width, height).rotateX(Math.PI / 2);
    const blurPlane = new THREE.Mesh(planeGeometry);
    const depthMaterial = new THREE.MeshDepthMaterial();
    depthMaterial.depthTest = depthMaterial.depthWrite = false;
    depthMaterial.onBeforeCompile = (shader) => {
      shader.uniforms = { ...shader.uniforms, ucolor: { value: new THREE.Color(colorKey) } };
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform vec3 ucolor;\n void main() {\n');
      // colourise the shadow; the falloff keeps the centre darker
      shader.fragmentShader = shader.fragmentShader.replace('vec4( vec3( 1.0 - fragCoordZ ), opacity );', 'vec4( ucolor * fragCoordZ * 2.0, ( 1.0 - fragCoordZ ) * 1.0 );');
    };
    const horizontalBlurMaterial = new THREE.ShaderMaterial(HorizontalBlurShader);
    const verticalBlurMaterial = new THREE.ShaderMaterial(VerticalBlurShader);
    verticalBlurMaterial.depthTest = horizontalBlurMaterial.depthTest = false;
    return { renderTarget, renderTargetBlur, planeGeometry, blurPlane, depthMaterial, horizontalBlurMaterial, verticalBlurMaterial };
  }, [resolution, width, height, colorKey]);

  useEffect(
    () => () => {
      res.renderTarget.dispose();
      res.renderTargetBlur.dispose();
      res.planeGeometry.dispose();
      res.depthMaterial.dispose();
      res.horizontalBlurMaterial.dispose();
      res.verticalBlurMaterial.dispose();
    },
    [res],
  );

  const blurShadows = (amount: number) => {
    const { blurPlane, horizontalBlurMaterial, verticalBlurMaterial, renderTarget, renderTargetBlur } = res;
    blurPlane.visible = true;
    blurPlane.material = horizontalBlurMaterial;
    horizontalBlurMaterial.uniforms.tDiffuse!.value = renderTarget.texture;
    horizontalBlurMaterial.uniforms.h!.value = amount / 256;
    gl.setRenderTarget(renderTargetBlur);
    gl.render(blurPlane, shadowCamera.current!);
    blurPlane.material = verticalBlurMaterial;
    verticalBlurMaterial.uniforms.tDiffuse!.value = renderTargetBlur.texture;
    verticalBlurMaterial.uniforms.v!.value = amount / 256;
    gl.setRenderTarget(renderTarget);
    gl.render(blurPlane, shadowCamera.current!);
    blurPlane.visible = false;
  };

  // As in drei: a re-render re-arms the `frames` budget so the shadow can refresh.
  let count = 0;
  useFrame(() => {
    if (!shadowCamera.current || !ref.current || !(frames === Infinity || count < frames)) return;
    count++;
    const initialBackground = scene.background;
    const initialOverrideMaterial = scene.overrideMaterial;
    ref.current.visible = false;
    scene.background = null;
    scene.overrideMaterial = res.depthMaterial;
    gl.setRenderTarget(res.renderTarget);
    gl.render(scene, shadowCamera.current);
    blurShadows(blur);
    if (smooth) blurShadows(blur * 0.4);
    gl.setRenderTarget(null);
    ref.current.visible = true;
    scene.overrideMaterial = initialOverrideMaterial;
    scene.background = initialBackground;
  });

  return (
    <group rotation-x={Math.PI / 2} {...props} ref={ref}>
      <mesh geometry={res.planeGeometry} scale={[1, -1, 1]} rotation={[-Math.PI / 2, 0, 0]}>
        <meshBasicMaterial transparent map={res.renderTarget.texture} opacity={opacity} depthWrite={depthWrite} />
      </mesh>
      <orthographicCamera ref={shadowCamera} args={[-width / 2, width / 2, height / 2, -height / 2, near, far]} />
    </group>
  );
}

import { PLAYER } from '../config';
import { localToWorldMove, type Vec3 } from '../math';
import type { World } from '../world/world';
import type { InputCmd } from './types';

export interface MoveBody {
  pos: Vec3;
  vel: Vec3;
  grounded: boolean;
  sprinting: boolean;
  aiming: boolean;
  crouching: boolean;
  crouchT: number;
}

/** How far a (partly) crouched player's eye, head and body top drop. */
export const crouchDrop = (p: { crouchT?: number }) => (p.crouchT ?? 0) * PLAYER.crouchDrop;
/** Eye / head-hitbox centre / body-hitbox top above the feet, allowing for crouch. */
export const eyeHeightOf = (p: { crouchT?: number }) => PLAYER.eyeHeight - crouchDrop(p);
export const headYOf = (p: { crouchT?: number }) => PLAYER.headY - crouchDrop(p);
export const bodyTopOf = (p: { crouchT?: number }) => PLAYER.bodyTop - crouchDrop(p);

const wish = { x: 0, z: 0 };

/**
 * Shared character movement. Deterministic for a given input so the client can
 * predict its own movement with the exact code the server runs.
 */
export function stepMovement(body: MoveBody, input: InputCmd, dt: number, world: World, canSprint = true, ext?: Vec3, speedMul = 1, gravityMul = 1): void {
  let mx = input.moveX, mz = input.moveZ;
  const ml = Math.hypot(mx, mz);
  if (ml > 1) { mx /= ml; mz /= ml; }

  // Crouch (held) eases in/out; it cancels sprinting.
  body.crouching = !!input.crouch;
  const ct = dt / PLAYER.crouchTime;
  body.crouchT = body.crouching ? Math.min(1, body.crouchT + ct) : Math.max(0, body.crouchT - ct);
  // Sprint only when moving mostly forward and not aiming/firing/crouching.
  body.sprinting = canSprint && input.sprint && mz > 0.5 && !input.aim && !input.fire && !body.crouching;
  body.aiming = input.aim;
  let speed: number = body.aiming ? PLAYER.aimSpeed : body.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
  if (body.crouching) speed = Math.min(speed, PLAYER.crouchSpeed);
  speed *= speedMul;

  localToWorldMove(input.yaw, mx, mz, wish);
  const tx = wish.x * speed, tz = wish.z * speed;

  const accel = body.grounded ? PLAYER.groundAccel : PLAYER.airAccel;
  if (body.grounded && ml < 0.05) {
    // friction
    const sp = Math.hypot(body.vel.x, body.vel.z);
    const drop = PLAYER.friction * dt * Math.max(sp, 2);
    const ns = Math.max(0, sp - drop);
    if (sp > 0) { body.vel.x *= ns / sp; body.vel.z *= ns / sp; }
  } else {
    const dx = tx - body.vel.x, dz = tz - body.vel.z;
    const dl = Math.hypot(dx, dz);
    const maxDv = accel * dt;
    if (dl <= maxDv) { body.vel.x = tx; body.vel.z = tz; }
    else { body.vel.x += (dx / dl) * maxDv; body.vel.z += (dz / dl) * maxDv; }
  }

  if (input.jump && body.grounded) {
    body.vel.y = PLAYER.jumpVelocity;
    body.grounded = false;
  }

  integrate(body, dt, world, ext, gravityMul);
}

/** Apply velocity with collision. Also used for externally pushed bodies (gravity pulls). */
export function integrate(body: MoveBody, dt: number, world: World, ext?: Vec3, gravityMul = 1): void {
  const r = PLAYER.radius;
  const wasGrounded = body.grounded;
  body.vel.y -= PLAYER.gravity * gravityMul * dt;
  if (body.vel.y < -40) body.vel.y = -40;

  // horizontal, sub-stepped so fast pulls never tunnel through thin walls
  const hx = (body.vel.x + (ext ? ext.x : 0)) * dt, hz = (body.vel.z + (ext ? ext.z : 0)) * dt;
  const steps = Math.max(1, Math.ceil(Math.hypot(hx, hz) / 0.25));
  for (let i = 0; i < steps; i++) {
    const prevY = body.pos.y;
    body.pos.x += hx / steps;
    body.pos.z += hz / steps;
    // step up onto low surfaces when grounded
    if (body.grounded) {
      const g = world.groundHeight(body.pos.x, body.pos.z, r * 0.7, prevY + PLAYER.stepHeight);
      if (g > prevY && g - prevY <= PLAYER.stepHeight &&
          !world.overlaps(body.pos.x, body.pos.z, r, g + PLAYER.stepHeight, g + PLAYER.height)) {
        body.pos.y = g;
      }
    }
    world.resolveHorizontal(body.pos, r, PLAYER.height, body.grounded ? PLAYER.stepHeight : 0.05);
  }

  // vertical
  const oldY = body.pos.y;
  let ny = oldY + body.vel.y * dt;
  if (body.vel.y > 0) {
    const ceil = world.ceiling(body.pos.x, body.pos.z, r * 0.9, oldY + PLAYER.height - 0.01, ny + PLAYER.height);
    if (ceil !== Infinity) { ny = ceil - PLAYER.height; body.vel.y = 0; }
  }
  // grounded characters follow slopes upward by up to one step
  let ground = world.groundHeight(body.pos.x, body.pos.z, r * 0.7, Math.max(oldY, ny) + (wasGrounded ? PLAYER.stepHeight : 0.05));
  // safety net: if the feet ever end up embedded in geometry, climb out instead of falling through
  const embed = world.groundHeight(body.pos.x, body.pos.z, r * 0.3, ny + 0.9);
  if (embed > ground && embed > ny + 0.01 && !world.overlaps(body.pos.x, body.pos.z, r * 0.9, embed + PLAYER.stepHeight, embed + PLAYER.height)) ground = embed;
  if (ny <= ground) {
    ny = ground; body.vel.y = 0; body.grounded = true;
  } else if (wasGrounded && body.vel.y <= 0 && oldY - ground <= PLAYER.snapDown) {
    // stay glued to ramps / small steps down
    ny = ground; body.vel.y = 0; body.grounded = true;
  } else {
    body.grounded = false;
  }
  body.pos.y = ny;
}

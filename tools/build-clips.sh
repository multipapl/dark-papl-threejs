#!/bin/sh
# Rebuild clips.blend, every animation on the shared skeleton, and export it for the game: sh tools/build-clips.sh
. "$(dirname "$0")/env.sh"
here="$project/assets-src/characters"; raw="$here/clips/raw"
set --
while read -r name file; do set -- "$@" "$name=$raw/$file.FBX"; done <<LIST
idle A_U_Idle
walk_f A_U_WalkF
walk_b A_U_WalkB
walk_l A_U_WalkL
walk_r A_U_WalkR
run_f A_Jog_Fwd
run_b A_Jog_Bwd
run_l A_Jog_Left
run_r A_Jog_Right
idle_2h A_twohandedidle
run_2h_f A_twohandedRun_F
run_2h_b A_twohanded_Run_B
run_2h_l A_twohanded_Run_L
run_2h_r A_twohanded_Run_R
roll A_EvadeForward
backstep A_EvadeBack
light1 A_Attack_PrimaryA
light2 A_Attack_PrimaryB
light3 A_Attack_PrimaryC
strong A_Heavyattack3
charged A_ChargedAttack
running A_Runningattack
light1_2h A_Twohandedcombo1
light2_2h A_twohandedcombo2
light3_2h A_twohandedcombo3
strong_2h A_twohandedheavyattack
block A_Block
block_hit A_BlockHit
parry A_Parry
parried A_Parried
punch A_Melee_Light_Attack
drink A_DrinkPotion
hit_front A_Standing_react_large_front
hit_left HitReact_Left
hit_right HitReact_Right
fall A_KnockDown
get_up A_GetUp
LIST
blender --python tools/fit_to_skeleton.py -- "$here/mannequin/raw/model/mannequin-ash-p1-rig.fbx" "$raw/A_U_Idle.FBX" "$here/clips/clips.blend" "$@" &&
blender "$here/clips/clips.blend" --python tools/export_character.py -- clips "$project/public/assets/characters/clips.glb"

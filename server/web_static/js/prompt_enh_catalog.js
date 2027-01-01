// Catalog and parameter defaults for the 90 prompt-enhancement nodes.
// Pure data + pure helpers (zero imports) — safe to load in Node for verification.

export const PROMPT_ENH_GROUPS = [
  'Structure & Mixing',
  'Camera & Composition',
  'Lighting & Atmosphere',
  'Color & Film Stock',
  'Character & Wardrobe',
  'Action & Physics',
  'Environment & World',
  'Style & Mood',
  'AI Writer & Adapters',
  'Guardrails & Pipeline',
];

export const PE_PARAM_DEFAULTS = {
  subtype: "", bypassed: false, base_text: "", base_position: "fallback",
  base_negative: "", strength: "balanced", intensity: 50, b_subject: "",
  b_action: "", b_env: "", b_camera: "", b_lighting: "",
  b_mood: "", b_style: "", block_order: "subject,action,env,camera,lighting,mood,style", source_text: "",
  note_style: "clean", merge_mode: "ordered", merge_sep: ", ", dedupe: true,
  input_order: "", remove_filler: true, custom_stopwords: "masterpiece, best quality, 8k, ultra detailed, highly detailed, trending on artstation", dedupe_level: "phrase",
  max_words_clean: 0, section_order: "camera,subject,action,env,lighting,style", extract_slot: "camera", active_branch: 1,
  active_src: "", prefix_text: "", suffix_text: "", glue_sep: ", ",
  target_words: 80, trim_mode: "compress", shot_size: "medium", cam_angle: "eye_level",
  focal_mm: 50, lens_type: "spherical", composition: "rule_of_thirds", sync_shot: false,
  size_preset: "medium", custom_size_note: "", angle_preset: "eye_level", tilt_deg: 0,
  lens_mm: 50, lens_optics: "spherical_prime", aperture_f: "2.8", dof_mode: "shallow",
  dof_fstop: "1.4", comp_rule: "rule_of_thirds", fg_occluder: "doorway_edge", bg_separation: "atmospheric",
  move_kind: "slow_dolly_in", move_speed: "slow", pov_kind: "first_person", key_pattern: "rembrandt",
  light_ratio: "4_1", tod_preset: "golden_hour", practical_src: "none", atmos_haze: "subtle",
  sync_light_shot: false, key_pat: "rembrandt", contrast_ratio: "4_1", shadow_detail: "retain_shadow_detail",
  tod_kind: "golden_hour", practical_kind: "warm_table_lamp", practical_mix: "balanced", volumetric_kind: "dust_god_rays",
  volumetric_density: 45, weather_kind: "light_rain", wet_intensity: 50, gobo_kind: "venetian_blinds",
  temp_mix: "warm_interior_cool_window", palette_preset: "teal_orange", palette_custom: "", mono_kind: "silver_gelatin",
  stock_kind: "vision3_500t", grain_amount: 30, halation_level: "subtle", curve_kind: "filmic_roll",
  skin_mode: "natural_texture", show_pores: true, anti_waxy: true, dominant_col: "charcoal grey",
  secondary_col: "muted amber", accent_col: "crimson red", accent_hex: "#c81e2b", sat_mode: "muted_realism",
  accent_color_target: "red", print_kind: "kodak_2383", char_id: "", include_costume: true,
  include_material_detail: true, preserve_canon_clause: true, expr_beat: "jaw_tension", gaze_dir: "off_camera_left",
  pose_energy: "natural_relaxed", hand_action: "grip_cup", hand_detail_level: "natural", fabric_kind: "worn_leather",
  wear_level: 40, hair_motion: "backlit_wisps", override_canon_hair: false, realism_level: 50,
  under_eye_fatigue: true, fabric_wrinkles: true, block_layout: "two_shot_triangle", char_ids_csv: "",
  rim_boost: true, limb_separation: true, bg_contrast_sep: "tonal", action_input: "",
  action_style: "grounded", shutter_mode: "frozen_crisp", shutter_speed: "1/1000s", mass_feel: "heavy_realistic",
  recoil_follow: true, fx_kind: "water_splash", fx_density: 50, cloth_item: "coat_tails",
  wind_force: 45, stunt_kind: "parkour_vault", micro_set: "breath_breeze", motion_subtlety: "subtle",
  phase_beat: "before_impact", time_mode: "slow_motion_120", env_clutter: "lived_in", env_depth_layers: true,
  loc_id: "", loc_lighting_mood: "", arch_kind: "brutalist_concrete", prop_id: "",
  prop_detail_focus: "materials_wear", clean_markings: false, clutter_density: 45, story_objects: "",
  terrain_kind: "misty_mountains", urban_set: "wet_neon_street", scale_kind: "epic_tiny_figure", scale_subject_hint: "",
  clean_level: "clean_backdrop", keep_ground_shadow: true, style_source: "curated", curated_style_id: "neo-noir-anamorphic",
  curated_style_name: "Neo-Noir Anamorphic", curated_style_prompt: "", custom_style_prompt: "", style_strength: "medium",
  voice_kind: "neorealism", voice_weight: "balanced", genre_kind: "neo_noir", decade_kind: "1970s_new_hollywood",
  mood_emotion: "dread", mood_custom: "", legend_style: "auto", expected_refs: 0,
  restore_face_clause: true, anchor_source: "project_style", anchor_position: "end", suppress_dup: true,
  pv_keep_camera: true, pv_keep_positions: true, pv_keep_poses: true, pv_keep_scale: true,
  pv_change_target: "lighting, materials, textures and final rendering detail", strip_art_words: true, photo_anchor_level: "natural", ai_mode: "cinematic",
  ai_target_words: 90, ai_target_model: "auto", ai_custom_instruction: "", ai_temp: 0.7,
  variant_count: 3, variant_index: 1, variant_direction: "lighting_mood", edit_strength_word: "balanced",
  change_focus: "", keep_subject: true, keep_background: true, keep_face_identity: true,
  edit_use_ai: false, h3_kind: "image", h3_preserve_tags: true, h3_sound_cue: "",
  h3_motion_line: "", h3_use_ai: false, flux_flow_style: "prose_paragraph", flux_drop_tag_weights: true,
  tag_max_count: 40, tag_use_weights: false, tag_quality_prefix: "", vid_cam_priority: "camera_first",
  vid_motion_pace: "natural_pace", vid_audio_line: "", scene_id_override: "", scw_focus: "shot_accurate",
  scw_length: 100, local_richness: "medium", local_category_hint: "cinematic", neg_anatomy: true,
  neg_text_watermark: true, neg_cartoon_cgi: true, neg_extra_people: false, neg_overexposed: true,
  neg_unwanted_blur: false, neg_custom: "", neg_mode: "merge", neg_include_base: true,
  neg_extra_text: "", neg_resolve_conflicts: true, cg_check_scene_tod: true, cg_check_scene_intext: true,
  cg_check_wardrobe: true, cg_autofix: false, cg_inject_missing_canon: false, fl_strict_phrase: "preserve exact facial identity and likeness from reference, do not change face",
  fl_include_names: true, frozen: false, frozen_text: "", frozen_neg: "",
  token_budget_n: 220, budget_priority_order: "subject,action,camera,lighting,style", norm_mode: "local", norm_fix_articles: true,
  probe_show_chain: true, branch_label: "Branch A", branch_color: "#2563eb",
};

function humanize(v) {
  return String(v).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function normOpts(opts) {
  if (!Array.isArray(opts)) return [];
  return opts.map(o => Array.isArray(o) ? o : [o, humanize(o)]);
}

function f(key, label, type = 'select', extra = {}) {
  const out = {
    key, label, type,
    onCard: !!extra.onCard,
    placeholder: extra.placeholder || '',
    full: extra.full !== undefined ? !!extra.full : type === 'textarea',
  };
  if (type === 'select') out.options = normOpts(extra.options || []);
  if (type === 'range') {
    out.min = extra.min !== undefined ? extra.min : 0;
    out.max = extra.max !== undefined ? extra.max : 100;
    out.step = extra.step !== undefined ? extra.step : 1;
  }
  return out;
}

const GROUP_COLORS = [ { "bg": "#e3eeff", "accent": "#2563eb" }, { "bg": "#eee9ff", "accent": "#7c3aed" }, { "bg": "#fef3cf", "accent": "#d97706" }, { "bg": "#fde6f2", "accent": "#db2777" }, { "bg": "#dcf7e4", "accent": "#16a34a" }, { "bg": "#ffeadb", "accent": "#ea580c" }, { "bg": "#d6f5ee", "accent": "#0d9488" }, { "bg": "#f8e3ff", "accent": "#c026d3" }, { "bg": "#e4e9ff", "accent": "#4f46e5" }, { "bg": "#e7edf3", "accent": "#475569" }
];

// [id, name, badge, desc, fields] — names match backend pe_catalog_name()
const RAW_NODES = [
  // Structure & Mixing (1-9)
  ["prompt_builder", "Prompt Builder", "Local", "Compose structured prompt blocks in custom order (subject, action, env, camera, lighting, mood, style).", [
    f("b_subject", "Subject", "textarea", { onCard: true, placeholder: "Main subject & appearance…" }),
    f("b_action", "Action", "textarea", { onCard: true, placeholder: "Action taking place…" }),
    f("b_env", "Environment", "text", { onCard: true, placeholder: "Setting / environment" }),
    f("b_camera", "Camera block", "textarea", {}),
    f("b_lighting", "Lighting block", "textarea", {}),
    f("b_mood", "Mood block", "textarea", {}),
    f("b_style", "Style block", "textarea", {}),
    f("block_order", "Block order (CSV)", "text", { full: true }),
  ]],
  ["prompt_source", "Prompt Source", "Local", "Seed or override chain text from clean text, tags or prose with style shaping.", [
    f("source_text", "Source text", "textarea", { onCard: true, placeholder: "Prompt text…" }),
    f("note_style", "Source style", "select", { options: [["clean","Clean"],["tags","Tags"],["prose","Prose sentences"]], onCard: true }),
  ]],
  ["prompt_merge", "Prompt Merge", "Local", "Merge upstream prompts with separator, prose/newline mode and dedupe; order via input_order.", [
    f("merge_mode", "Merge mode", "select", { options: [["ordered","Ordered (separator)"],["prose","Prose sentences"],["newline","New lines"]], onCard: true }),
    f("merge_sep", "Separator", "text", { onCard: true, placeholder: ", " }),
    f("dedupe", "Deduplicate", "check", { onCard: true }),
    f("input_order", "Input order (source IDs CSV)", "text", { full: true }),
  ]],
  ["prompt_clean", "Prompt Clean & Dedupe", "Local", "Remove filler hype and repeated tags/phrases; optional word cap.", [
    f("dedupe_level", "Dedupe level", "select", { options: [["phrase","Phrase dedupe"],["aggressive","Aggressive overlap"],["none","None"]], onCard: true }),
    f("remove_filler", "Remove filler hype", "check", { onCard: true }),
    f("max_words_clean", "Max words (0 = off)", "range", { onCard: true, min: 0, max: 600, step: 5 }),
    f("custom_stopwords", "Custom stopwords", "textarea", {}),
  ]],
  ["section_reorder", "Section Reorder", "Local", "Classify prompt clauses into sections and reorder them.", [
    f("section_order", "Section order CSV", "text", { onCard: true, full: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["section_extract", "Extract Section", "Local", "Extract one clause section (camera, lighting, env…) from input prompt.", [
    f("extract_slot", "Section to extract", "select", { options: [["camera","Camera"],["lighting","Lighting"],["style","Style"],["action","Action"],["env","Environment"],["subject","Subject"],["all","All sections"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["prompt_switch", "Prompt Switch", "Local", "Select between incoming prompt branches by branch number or chosen source.", [
    f("active_branch", "Active branch #", "range", { onCard: true, min: 1, max: 8, step: 1 }),
    f("active_src", "Input source", "text", { onCard: true }),
  ]],
  ["prefix_suffix", "Prefix & Suffix Glue", "Local", "Glue fixed prefix and suffix text around the incoming prompt.", [
    f("prefix_text", "Prefix text", "textarea", { onCard: true, placeholder: "Prepended text…" }),
    f("suffix_text", "Suffix text", "textarea", { onCard: true, placeholder: "Appended text…" }),
    f("glue_sep", "Glue separator", "text", {}),
  ]],
  ["length_targeter", "Length Targeter", "Local", "Target word count via gentle compression or hard trim.", [
    f("target_words", "Target words", "range", { onCard: true, min: 10, max: 500, step: 5 }),
    f("trim_mode", "Trim mode", "select", { options: [["compress","Compress"],["hard_trim","Hard trim"]], onCard: true }),
  ]],
  // Camera & Composition (10-18)
  ["camera_director", "Camera & Lens Director", "Local", "Full camera package: shot size, angle, focal length, lens optics and shot sync.", [
    f("size_preset", "Shot size", "select", { options: [["extreme_wide","Extreme Wide"],["wide","Wide"],["medium_wide","Medium Wide"],["medium","Medium"],["medium_close","Medium Close-Up"],["close_up","Close-Up"],["extreme_close_up","Extreme Close-Up"],["macro","Macro"],["over_shoulder","Over Shoulder"],["insert","Insert Detail"]], onCard: true }),
    f("angle_preset", "Camera angle", "select", { options: [["eye_level","Eye Level"],["low_angle","Low Angle"],["high_angle","High Angle"],["dutch_tilt","Dutch Tilt"],["overhead_birdseye","Bird's-Eye Overhead"],["worms_eye","Worm's-Eye"],["ground_level","Ground Level"],["over_shoulder","Over Shoulder"],["profile_side","Profile Side"],["three_quarter","Three-Quarter"]], onCard: true }),
    f("lens_mm", "Focal length (mm)", "range", { onCard: true, min: 10, max: 200, step: 1 }),
    f("lens_optics", "Lens optics", "select", { options: [["spherical_prime","Spherical Prime"],["anamorphic","Anamorphic"],["vintage_cine","Vintage Cinema"],["macro_optics","Macro Optics"],["tilt_shift","Tilt-Shift"]], onCard: true }),
    f("custom_size_note", "Custom framing note", "text", {}),
    f("sync_shot", "Sync from shot card", "check", {}),
  ]],
  ["shot_size", "Shot Size Preset", "Local", "Pin exact shot size preset and optional framing note.", [
    f("shot_size", "Shot size", "select", { options: [["extreme_wide","Extreme Wide"],["wide","Wide"],["medium_wide","Medium Wide"],["medium","Medium"],["medium_close","Medium Close-Up"],["close_up","Close-Up"],["extreme_close_up","Extreme Close-Up"],["macro","Macro"],["over_shoulder","Over Shoulder"],["insert","Insert Detail"]], onCard: true }),
    f("custom_size_note", "Framing note", "text", { onCard: true, placeholder: "e.g. waist-up tight framing" }),
  ]],
  ["camera_angle", "Camera Angle", "Local", "Set camera angle preset and Dutch tilt angle in degrees.", [
    f("angle_preset", "Angle preset", "select", { options: [["eye_level","Eye Level"],["low_angle","Low Angle"],["high_angle","High Angle"],["dutch_tilt","Dutch Tilt"],["overhead_birdseye","Bird's-Eye Overhead"],["worms_eye","Worm's-Eye"],["ground_level","Ground Level"],["over_shoulder","Over Shoulder"],["profile_side","Profile Side"],["three_quarter","Three-Quarter"]], onCard: true }),
    f("tilt_deg", "Tilt (degrees)", "range", { onCard: true, min: -45, max: 45, step: 1 }),
  ]],
  ["focal_lens", "Focal Length & Lens", "Local", "Specify focal length in mm, lens optical character and aperture.", [
    f("lens_mm", "Focal length (mm)", "range", { onCard: true, min: 8, max: 400, step: 1 }),
    f("lens_optics", "Lens optics", "select", { options: [["spherical_prime","Spherical Prime"],["spherical","Spherical"],["anamorphic","Anamorphic"],["vintage","Vintage Uncoated"],["macro","Macro"],["tilt_shift","Tilt-Shift"]], onCard: true }),
    f("aperture_f", "Aperture", "select", { options: [["1.2","f/1.2"],["1.4","f/1.4"],["2","f/2"],["2.8","f/2.8"],["4","f/4"],["5.6","f/5.6"],["8","f/8"],["11","f/11"],["16","f/16"]], onCard: true }),
    f("focal_mm", "Fallback focal (mm)", "range", { min: 8, max: 400, step: 1 }),
  ]],
  ["depth_of_field", "Depth of Field", "Local", "Depth of field style and f-stop aperture.", [
    f("dof_mode", "DoF mode", "select", { options: [["shallow","Shallow DoF"],["deep","Deep Focus"],["tilt_shift_plane","Tilt-Shift Plane"],["rack_focus_hint","Rack Focus"],["bokeh_cream","Creamy Bokeh"]], onCard: true }),
    f("dof_fstop", "f-stop", "select", { options: [["1.2","f/1.2"],["1.4","f/1.4"],["2","f/2"],["2.8","f/2.8"],["4","f/4"],["5.6","f/5.6"],["8","f/8"],["11","f/11"],["16","f/16"]], onCard: true }),
  ]],
  ["composition_grid", "Composition Grid", "Local", "Apply classic compositional structure and balance.", [
    f("comp_rule", "Composition rule", "select", { options: [["rule_of_thirds","Rule of Thirds"],["golden_ratio","Golden Ratio"],["center_symmetry","Center Symmetry"],["leading_lines","Leading Lines"],["frame_within_frame","Frame Within Frame"],["diagonal_dynamic","Diagonal Dynamic"],["negative_space","Negative Space"],["triangular_blocking","Triangular Blocking"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["foreground_depth", "Foreground & Depth Layers", "Local", "Foreground occluder framing and background depth separation.", [
    f("fg_occluder", "Foreground element", "select", { options: [["doorway_edge","Doorway Edge"],["foliage_leaves","Foliage Leaves"],["window_rain_glass","Rainy Window Glass"],["silhouette_shoulder","Foreground Shoulder"],["practical_prop","Practical Prop Frame"],["none","None"]], onCard: true }),
    f("bg_separation", "Background separation", "select", { options: [["atmospheric","Atmospheric Depth"],["bokeh_blur","Creamy Bokeh Blur"],["light_pool_separation","Light Pool Separation"],["tonal_contrast","Tonal Contrast"]], onCard: true }),
  ]],
  ["camera_move", "Camera Movement", "Local", "Cinematic camera movement type and movement pace.", [
    f("move_kind", "Camera move", "select", { options: [["slow_dolly_in","Slow Dolly In"],["lateral_track","Lateral Track"],["crane_descend","Crane Descend"],["crane_up","Crane Up"],["orbit_arc","Orbit Arc"],["handheld_push","Handheld Push"],["static_locked","Static Locked"],["whip_pan","Whip Pan"],["zoom_burst","Zoom Burst"]], onCard: true }),
    f("move_speed", "Move speed", "select", { options: [["very_slow","Very Slow"],["slow","Slow"],["steady","Steady"],["natural","Natural"],["brisk","Brisk"],["fast","Fast"]], onCard: true }),
  ]],
  ["pov_perspective", "POV & Perspective", "Local", "Set viewpoint perspective (POV, over-shoulder, body cam, aerial…).", [
    f("pov_kind", "POV type", "select", { options: [["first_person","First-Person POV"],["over_shoulder_pov","Over-Shoulder POV"],["third_person_observer","Third-Person Observer"],["dutch_subjective","Dutch Subjective"],["fisheye_subjective","Fisheye POV"],["body_cam","Body Cam"],["aerial_drone","Aerial Drone"],["security_cam","Security Cam"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  // Lighting & Atmosphere (19-27)
  ["lighting_director", "Lighting & Atmosphere", "Local", "Key pattern, contrast ratio, time of day, haze and shot sync lighting package.", [
    f("key_pattern", "Key light pattern", "select", { options: [["rembrandt","Rembrandt"],["split","Split"],["butterfly","Butterfly"],["loop","Loop"],["broad","Broad"],["short","Short"],["rim_silhouette","Rim Silhouette"],["top_down","Top Down"],["underlight","Underlight"],["chiaroscuro","Chiaroscuro"],["cross_light","Cross Light"]], onCard: true }),
    f("light_ratio", "Lighting ratio", "select", { options: [["1_1","1:1 Flat"],["2_1","2:1 Soft"],["4_1","4:1 Dramatic"],["8_1","8:1 Noir"],["16_1","16:1 High Noir"],["32_1","32:1 Brutalist"]], onCard: true }),
    f("tod_preset", "Time of day", "select", { options: [["golden_hour","Golden Hour"],["blue_hour","Blue Hour"],["solar_noon","Solar Noon"],["overcast_day","Overcast Day"],["civil_dawn","Civil Dawn"],["twilight_deep_blue","Deep Twilight Blue"],["night_sodium","Night Sodium"],["night_moonlight","Moonlight Night"],["midnight_overcast","Midnight Overcast"],["magic_hour","Magic Hour"]], onCard: true }),
    f("atmos_haze", "Atmospheric haze", "select", { options: [["clear_dry_air","Clear Dry Air"],["subtle","Subtle"],["moderate","Moderate"],["heavy_haze","Heavy Haze"]], onCard: true }),
    f("sync_light_shot", "Sync from shot card", "check", {}),
  ]],
  ["light_pattern", "Lighting Pattern", "Local", "Classic key light pattern and shadow detail treatment.", [
    f("key_pat", "Key pattern", "select", { options: [["rembrandt","Rembrandt"],["split","Split"],["butterfly","Butterfly"],["loop","Loop"],["broad","Broad"],["short","Short"],["rim_silhouette","Rim Silhouette"],["top_down","Top Down"],["underlight","Underlight"],["chiaroscuro","Chiaroscuro"],["cross_light","Cross Light"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["contrast_ratio", "Contrast Ratio", "Local", "Key-to-fill lighting ratio for drama and shadow depth.", [
    f("contrast_ratio", "Contrast ratio", "select", { options: [["1_1","1:1 Flat"],["2_1","2:1 Soft"],["4_1","4:1 Dramatic"],["8_1","8:1 Noir"],["16_1","16:1 High Noir"],["32_1","32:1 Brutalist"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["time_of_day", "Time of Day", "Local", "Time-of-day lighting signature from golden hour to night.", [
    f("tod_kind", "Time of day", "select", { options: [["golden_hour","Golden Hour"],["blue_hour","Blue Hour"],["solar_noon","Solar Noon"],["overcast_day","Overcast Day"],["civil_dawn","Civil Dawn"],["twilight_deep_blue","Deep Twilight Blue"],["night_sodium","Night Sodium"],["night_moonlight","Moonlight Night"],["midnight_overcast","Midnight Overcast"],["magic_hour","Magic Hour"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["practical_lights", "Practical Lights", "Local", "Practical light source in frame and mix balance.", [
    f("practical_kind", "Practical source", "select", { options: [["warm_table_lamp","Warm Table Lamp"],["neon_tube_sign","Neon Tube Sign"],["sodium_streetlamp","Sodium Streetlamp"],["candle_flame","Candle Flame"],["fluorescent_tube","Fluorescent Tube"],["tv_screen_glow","TV Screen Glow"],["car_headlights","Car Headlights"],["fireplace_embers","Fireplace Embers"],["none","None"]], onCard: true }),
    f("practical_mix", "Practical mix", "select", { options: [["dominant","Practical Dominant"],["balanced","Balanced"],["accent_only","Accent Only"]], onCard: true }),
  ]],
  ["volumetric_light", "Volumetric Light", "Local", "Volumetric beams, haze shafts and atmospheric density.", [
    f("volumetric_kind", "Volumetric style", "select", { options: [["dust_god_rays","Dust God Rays"],["fog_beams","Fog Beams"],["smoke_shafts","Smoke Shafts"],["steam_backlight","Steam Backlight"],["rain_mist_glow","Rain Mist Glow"]], onCard: true }),
    f("volumetric_density", "Density", "range", { onCard: true, min: 0, max: 100, step: 1 }),
  ]],
  ["weather_physics", "Weather & Surface Physics", "Local", "Weather conditions and wetness/intensity level.", [
    f("weather_kind", "Weather", "select", { options: [["light_rain","Light Rain"],["heavy_downpour","Heavy Downpour"],["drizzle_fog","Drizzle & Fog"],["snow_flurries","Snow Flurries"],["heavy_blizzard","Heavy Blizzard"],["heat_haze","Heat Haze"],["sand_dust_storm","Sand & Dust Storm"],["sea_spray","Sea Spray"],["none","None"]], onCard: true }),
    f("wet_intensity", "Wetness / intensity", "range", { onCard: true, min: 0, max: 100, step: 1 }),
  ]],
  ["gobo_shadows", "Gobo Shadows", "Local", "Cast patterned gobo shadows (blinds, mullions, branches, bars…).", [
    f("gobo_kind", "Gobo pattern", "select", { options: [["venetian_blinds","Venetian Blinds"],["window_mullions","Window Mullions"],["tree_branch_lace","Tree Branch Lace"],["chainlink_fence","Chainlink Fence"],["louvre_slats","Louvre Slats"],["stained_glass","Stained Glass"],["banister_rail","Banister Rail"],["hard_bars","Hard Bars"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["color_temp", "Color Temperature", "Local", "Mixed warm/cool color temperature interplay.", [
    f("temp_mix", "Temperature mix", "select", { options: [["warm_interior_cool_window","Warm Interior / Cool Window"],["cool_ambient_warm_practical","Cool Ambient / Warm Practical"],["tungsten_pure_3200k","Pure Tungsten 3200K"],["daylight_5600k","Daylight 5600K"],["mixed_fluorescent_sodium","Fluorescent & Sodium"],["teal_shadow_warm_skin","Teal Shadows / Warm Skin"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  // Color & Film Stock (28-36)
  ["color_palette", "Color Palette", "Local", "Color palette harmony preset plus optional custom palette words.", [
    f("palette_preset", "Palette preset", "select", { options: [["teal_orange","Teal & Orange"],["red_green_complement","Red & Green"],["mono_chrome_blue","Monochrome Blue"],["pastel_sorbet","Pastel Sorbet"],["earthy_ochre","Earthy Ochre"],["noir_monochrome","Noir Monochrome"],["neon_magenta_cyan","Neon Magenta & Cyan"],["wes_pastel_symmetry","Retro Pastel Symmetry"],["desert_ochre_teal","Desert Ochre & Teal"],["crimson_charcoal","Crimson & Charcoal"],["custom","Custom"]], onCard: true }),
    f("palette_custom", "Custom palette note", "text", { onCard: true, placeholder: "e.g. sage and terracotta" }),
  ]],
  ["mono_toned", "Monochrome & Toned Print", "Local", "Monochrome print toning character.", [
    f("mono_kind", "Monochrome style", "select", { options: [["silver_gelatin","Silver Gelatin B&W"],["warm_sepia","Warm Sepia"],["selenium_split_tone","Selenium Split Tone"],["cyanotype_blue","Cyanotype Blue"],["platinum_palladium","Platinum Palladium"],["duotone_ink","Duotone Ink"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["film_stock", "Film Stock", "Local", "Motion-picture and still film stock color science.", [
    f("stock_kind", "Film stock", "select", { options: [["vision3_500t","Kodak Vision3 500T"],["vision3_250d","Kodak Vision3 250D"],["vision3_50d","Kodak Vision3 50D"],["double_x_5222","Kodak Double-X 5222"],["ektachrome_e100","Kodak Ektachrome E100"],["portra_400","Kodak Portra 400"],["superia_400","Fuji Superia 400"],["cinestill_800t","CineStill 800T"],["fuji_velvia_50","Fuji Velvia 50"],["kodachrome_64","Kodachrome 64"],["ilford_hp5","Ilford HP5 Plus"],["provia_100f","Fuji Provia 100F"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["grain_halation", "Grain & Halation", "Local", "Analog grain amount and highlight halation bloom.", [
    f("grain_amount", "Grain amount", "range", { onCard: true, min: 0, max: 100, step: 1 }),
    f("halation_level", "Halation", "select", { options: [["none","None"],["subtle","Subtle"],["medium","Medium"],["heavy","Heavy"]], onCard: true }),
  ]],
  ["tone_curve", "Tone Curve", "Local", "Tone curve roll-off and contrast response.", [
    f("curve_kind", "Tone curve", "select", { options: [["filmic_roll","Filmic Roll-Off"],["s_log_flat","S-Log Flat"],["crushed_matte","Crushed Matte"],["hard_s_curve","Hard S-Curve"],["lifted_faded","Lifted Faded"],["hdr_glow","HDR Glow"],["bleach_curve","Bleach Curve"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["skin_tone", "Skin Tone Rendering", "Local", "Skin texture, pore detail and skin tone rendering.", [
    f("skin_mode", "Skin rendering", "select", { options: [["natural_texture","Natural Texture"],["porcelain_smooth","Porcelain Smooth"],["sunburnt_warm","Sunburnt Warm"],["cool_pallid","Cool Pallid"],["deep_rich_melanin","Deep Rich Melanin"],["freckled_detailed","Freckled Detailed"]], onCard: true }),
    f("show_pores", "Show pores", "check", { onCard: true }),
    f("anti_waxy", "Anti-waxy guard", "check", {}),
  ]],
  ["color_script", "Restricted Color Script", "Local", "Dominant, secondary and accent color script.", [
    f("dominant_col", "Dominant color", "text", { onCard: true }),
    f("accent_col", "Accent color", "text", { onCard: true }),
    f("secondary_col", "Secondary color", "text", { full: true }),
  ]],
  ["saturation_pop", "Saturation & Color Pop", "Local", "Saturation level and selective accent color pop.", [
    f("sat_mode", "Saturation mode", "select", { options: [["muted_realism","Muted Realism"],["vibrant_cinema","Vibrant Cinema"],["pop_accent_only","Accent Pop Only"],["desaturated_cold","Cold Desaturated"],["hyper_saturated","Hyper Saturated"]], onCard: true }),
    f("accent_color_target", "Accent target", "select", { options: [["red","Red"],["blue","Blue"],["yellow","Yellow"],["green","Green"],["magenta","Magenta"],["orange","Orange"],["cyan","Cyan"]], onCard: true }),
  ]],
  ["print_process", "Cinema Print Look", "Local", "Photochemical print stock and lab process look.", [
    f("print_kind", "Print process", "select", { options: [["kodak_2383","Kodak 2383"],["kodak_2393","Kodak 2393"],["fuji_3513","Fuji 3513"],["technicolor_imbibition","Technicolor Imbibition"],["bleach_bypass_enr","Bleach Bypass ENR"],["cross_process_e6_c41","Cross Process E6/C41"],["lomo_toy_print","Lomo Toy Print"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  // Character & Wardrobe (37-45)
  ["character_bridge", "Character & Wardrobe Bridge", "Local", "Inject selected character canon, costume and material detail into prompt.", [
    f("char_id", "Character", "char_pick", { onCard: true }),
    f("include_costume", "Include costume", "check", { onCard: true }),
    f("preserve_canon_clause", "Keep canon clause", "check", { onCard: true }),
    f("include_material_detail", "Material detail", "check", {}),
  ]],
  ["micro_expression", "Facial Expression", "Local", "Subtle facial micro-expression and gaze direction.", [
    f("expr_beat", "Expression beat", "select", { options: [["jaw_tension","Jaw Tension"],["quiet_suppressed_grief","Suppressed Grief"],["wary_suspicion","Wary Suspicion"],["softened_relief","Softened Relief"],["controlled_fury","Controlled Fury"],["flicker_of_doubt","Flicker of Doubt"],["restrained_smile","Restrained Smile"],["exhausted_numbness","Exhausted Numbness"],["startled_realization","Startled Realization"]], onCard: true }),
    f("gaze_dir", "Gaze direction", "select", { options: [["off_camera_left","Off-Camera Left"],["direct_lens","Direct into Lens"],["downcast_eyes","Downcast Eyes"],["past_shoulder","Past Shoulder"],["eye_contact_subject","Eye Contact (Subject)"],["distant_thousand_yard","Thousand-Yard Stare"]], onCard: true }),
  ]],
  ["pose_mechanics", "Pose & Body Mechanics", "Local", "Body posture energy, balance and mechanical tension.", [
    f("pose_energy", "Pose energy", "select", { options: [["natural_relaxed","Natural Relaxed"],["coiled_tension","Coiled Tension"],["weary_slumped","Weary Slumped"],["assertive_open","Assertive Open"],["off_balance_lean","Off-Balance Lean"],["mid_turn_pivot","Mid-Turn Pivot"],["contrapposto","Contrapposto"],["braced_against_wind","Braced Against Wind"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["hand_gesture", "Hand Gesture & Contact", "Local", "Explicit hand pose and articulation detail level.", [
    f("hand_action", "Hand action", "select", { options: [["grip_cup","Grip Cup"],["clench_fist","Clenched Fist"],["reach_out_fingers","Reaching Fingers"],["rest_on_surface","Rest on Surface"],["adjust_collar","Adjust Collar"],["hold_prop_delicate","Hold Prop Delicately"],["point_direct","Point Directly"],["clasp_hands","Clasped Hands"],["wipe_face","Wipe Face"],["grip_rail","Grip Rail"]], onCard: true }),
    f("hand_detail_level", "Hand detail", "select", { options: [["natural","Natural"],["anatomical","Anatomical"],["expressive","Expressive"]], onCard: true }),
  ]],
  ["costume_material", "Costume Material", "Local", "Garment fabric weave and wear level.", [
    f("fabric_kind", "Fabric material", "select", { options: [["worn_leather","Worn Leather"],["raw_denim","Raw Denim"],["heavy_wool_tweed","Heavy Wool Tweed"],["silk_charmeuse","Silk Charmeuse"],["linen_slub","Linen Slub"],["weatherproof_canvas","Weatherproof Canvas"],["shearling_suede","Shearling Suede"],["knit_merino","Merino Knit"],["technical_nylon","Technical Nylon"]], onCard: true }),
    f("wear_level", "Wear level", "range", { onCard: true, min: 0, max: 100, step: 1 }),
  ]],
  ["hair_dynamics", "Hair Dynamics", "Local", "Hair motion, flyaways and canon hair override flag.", [
    f("hair_motion", "Hair motion", "select", { options: [["backlit_wisps","Backlit Wisps"],["wind_swept_strands","Wind-Swept Strands"],["wet_clumped_locks","Wet Clumped Locks"],["static_flyaways","Static Flyaways"],["braid_swing","Braid Swing"],["still_smooth_fall","Smooth Still Fall"],["hat_pressed_tousled","Hat-Pressed Tousled"]], onCard: true }),
    f("override_canon_hair", "Override canon hair", "check", { onCard: true }),
  ]],
  ["lived_in_realism", "Lived-in Realism", "Local", "Lived-in imperfections: fatigue, wrinkles and realism level.", [
    f("realism_level", "Realism level", "range", { onCard: true, min: 0, max: 100, step: 1 }),
    f("under_eye_fatigue", "Under-eye fatigue", "check", { onCard: true }),
    f("fabric_wrinkles", "Fabric wrinkles", "check", {}),
  ]],
  ["multi_blocking", "Multi-Character Blocking", "Local", "Spatial multi-character blocking layout and cast order.", [
    f("block_layout", "Blocking layout", "select", { options: [["two_shot_triangle","Two-Shot Triangle"],["l_shaped_group","L-Shaped Group"],["line_profile_confrontation","Line Confrontation"],["deep_staggered_layers","Staggered Depth Layers"],["circle_gathering","Circle Gathering"],["oppositional_staredown","Staredown Opposing"],["over_shoulder_dominant","Dominant Over-Shoulder"]], onCard: true }),
    f("char_ids_csv", "Character names CSV", "text", { onCard: true, placeholder: "Optional names (blank = scene cast)", full: true }),
  ]],
  ["silhouette_read", "Silhouette Readability", "Local", "Silhouette separation, rim boost and limb separation.", [
    f("bg_contrast_sep", "Separation mode", "select", { options: [["tonal","Tonal Separation"],["luminance","Luminance Contrast"]], onCard: true }),
    f("rim_boost", "Rim light boost", "check", { onCard: true }),
    f("limb_separation", "Limb separation", "check", {}),
  ]],
  // Action & Physics (46-54)
  ["action_choreo", "Action Choreographer", "Local", "Choreographed physical action beat and style.", [
    f("action_input", "Action beat note", "text", { onCard: true, placeholder: "e.g. lunging for falling glass" }),
    f("action_style", "Action style", "select", { options: [["grounded","Grounded"],["martial_flow","Martial Flow"],["brutal_kinetic","Brutal Kinetic"],["graceful_ballet","Graceful Ballet"],["chaotic_brawl","Chaotic Brawl"],["precision_stunt","Precision Stunt"]], onCard: true }),
  ]],
  ["motion_dynamics", "Motion Dynamics", "Local", "Shutter speed and motion-blur / freeze behavior.", [
    f("shutter_mode", "Shutter / blur mode", "select", { options: [["frozen_crisp","Frozen Crisp"],["motion_blur_180","Motion Blur 180°"],["long_exposure_trails","Long Exposure Trails"],["step_print_smear","Step-Print Smear"],["high_speed_flash","High-Speed Flash"]], onCard: true }),
    f("shutter_speed", "Shutter speed", "select", { options: [["1/10000s","1/10000s"],["1/2000s","1/2000s"],["1/1000s","1/1000s"],["1/250s","1/250s"],["1/48s","1/48s"],["1/24s","1/24s"],["1/8s","1/8s"]], onCard: true }),
  ]],
  ["physics_inertia", "Physics & Weight", "Local", "Mass feel, inertia and recoil follow-through.", [
    f("mass_feel", "Mass feel", "select", { options: [["heavy_realistic","Heavy Realistic"],["light_agile","Light Agile"],["momentum_laden","Momentum-Laden"],["underwater_drag","Underwater Drag"],["zero_g_float","Zero-G Float"]], onCard: true }),
    f("recoil_follow", "Recoil follow-through", "check", { onCard: true }),
  ]],
  ["fx_particles", "Fluid, Fire & Particles", "Local", "Practical FX particles with density control.", [
    f("fx_kind", "FX type", "select", { options: [["water_splash","Water Splash"],["fire_sparks","Fire Sparks"],["embers_ash","Embers & Ash"],["dust_cloud","Dust Cloud"],["smoke_plume","Smoke Plume"],["shattered_glass","Shattered Glass"],["debris_burst","Debris Burst"],["snow_spray","Snow Spray"],["oil_mist","Oil Mist"]], onCard: true }),
    f("fx_density", "FX density", "range", { onCard: true, min: 0, max: 100, step: 1 }),
  ]],
  ["cloth_motion", "Cloth Motion", "Local", "Secondary cloth motion driven by wind force.", [
    f("cloth_item", "Cloth element", "select", { options: [["coat_tails","Coat Tails"],["loose_shirt","Loose Shirt"],["flowing_dress","Flowing Dress"],["scarf_ribbon","Scarf Ribbon"],["cape_fabric","Cape Fabric"],["trouser_cuff","Trouser Cuff"]], onCard: true }),
    f("wind_force", "Wind force", "range", { onCard: true, min: 0, max: 100, step: 1 }),
  ]],
  ["stunt_impact", "Stunt & Impact", "Local", "High-energy stunt beat and impact style.", [
    f("stunt_kind", "Stunt type", "select", { options: [["parkour_vault","Parkour Vault"],["roll_breakfall","Roll Breakfall"],["wall_run_push","Wall-Run Push"],["impact_collision","Impact Collision"],["slide_tackle","Slide Tackle"],["explosion_wave","Explosion Wave"],["leap_gap","Leap Gap"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["micro_motion", "Micro-Motion", "Local", "Ambient micro-motions keeping frame alive.", [
    f("micro_set", "Micro-motion set", "select", { options: [["breath_breeze","Breath & Breeze"],["eyelash_flutter","Eyelash Flutter"],["finger_tremor","Finger Tremor"],["candle_flicker","Candle Flicker"],["steam_curl","Steam Curl"],["rain_drip_slide","Rain Drip Slide"]], onCard: true }),
    f("motion_subtlety", "Subtlety", "select", { options: [["barely_perceptible","Barely Perceptible"],["gentle","Gentle"],["subtle","Subtle"]], onCard: true }),
  ]],
  ["action_phase", "Action Phasing", "Local", "Exact micro-phase of an action arc.", [
    f("phase_beat", "Action phase", "select", { options: [["windup_anticipation","Windup Anticipation"],["before_impact","Before Impact"],["point_of_contact","Point of Contact"],["follow_through","Follow Through"],["aftermath_stillness","Aftermath Stillness"],["mid_fall_apex","Mid-Fall Apex"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["time_scale", "Time Scale", "Local", "Time speed feel from real-time 24fps to ultra-slow motion.", [
    f("time_mode", "Time scale mode", "select", { options: [["real_time_24","Real-Time 24fps"],["slow_motion_120","Slow Motion 120fps"],["ultra_slow_1000fps","Ultra Slow 1000fps"],["timelapse_flow","Timelapse Flow"],["speed_ramp_accel","Speed Ramp Accel"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  // Environment & World (55-63)
  ["env_dressing", "Environment Set Dressing", "Local", "Environment set dressing style and depth layers.", [
    f("env_clutter", "Dressing style", "select", { options: [["minimal_clean","Minimal Clean"],["lived_in","Lived-In"],["cluttered_dense","Cluttered Dense"],["abandoned_decay","Abandoned Decay"],["industrial_workshop","Industrial Workshop"],["domestic_cozy","Domestic Cozy"]], onCard: true }),
    f("env_depth_layers", "Depth prop layers", "check", { onCard: true }),
  ]],
  ["location_bridge", "Location Card Bridge", "Local", "Bind project location canon into the prompt with mood note.", [
    f("loc_id", "Location", "loc_pick", { onCard: true }),
    f("loc_lighting_mood", "Lighting mood note", "text", { onCard: true, placeholder: "Optional mood detail" }),
  ]],
  ["architecture_style", "Architecture Style", "Local", "Architectural style and construction language.", [
    f("arch_kind", "Architecture", "select", { options: [["brutalist_concrete","Brutalist Concrete"],["art_deco_geometric","Art Deco Geometric"],["victorian_gothic","Victorian Gothic"],["mid_century_modern","Mid-Century Modern"],["japanese_minimalist","Japanese Minimalist"],["industrial_loft","Industrial Loft"],["bauhaus_rationalist","Bauhaus Rationalist"],["mediterranean_stone","Mediterranean Stone"],["soviet_modernist","Soviet Modernist"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["hero_prop", "Hero Prop Detail", "Local", "Hero prop detail focus with optional project prop link.", [
    f("prop_id", "Prop", "prop_pick", { onCard: true }),
    f("prop_detail_focus", "Detail focus", "select", { options: [["materials_wear","Materials & Wear"],["engraved_inscriptions","Engraved Inscriptions"],["mechanical_parts","Mechanical Parts"],["patina_corrosion","Patina & Corrosion"],["craftsmanship_finish","Craftsmanship Finish"]], onCard: true }),
    f("clean_markings", "Clean logos/markings", "check", { onCard: true }),
  ]],
  ["clutter_dressing", "Lived-in Clutter", "Local", "Clutter density and storytelling object notes.", [
    f("clutter_density", "Clutter density", "range", { onCard: true, min: 0, max: 100, step: 1 }),
    f("story_objects", "Story objects", "text", { onCard: true, placeholder: "e.g. cold coffee, case files" }),
  ]],
  ["landscape_terrain", "Landscape Terrain", "Local", "Natural terrain and geological landscape type.", [
    f("terrain_kind", "Terrain type", "select", { options: [["misty_mountains","Misty Mountains"],["volcanic_basalt","Volcanic Basalt"],["desert_dunes","Desert Dunes"],["glacial_valley","Glacial Valley"],["coastal_cliffs","Coastal Cliffs"],["rolling_hills","Rolling Hills"],["salt_flats","Salt Flats"],["karst_pinnacles","Karst Pinnacles"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["urban_street", "Urban Street Detail", "Local", "Urban street set archetype.", [
    f("urban_set", "Urban set type", "select", { options: [["wet_neon_street","Wet Neon Street"],["old_town_cobblestone","Old Town Cobblestone"],["shibuya_crossing","Shibuya Crossing"],["industrial_dockyard","Industrial Dockyard"],["suburban_strip_mall","Suburban Strip Mall"],["foggy_london_lane","Foggy London Lane"],["chaotic_market_alley","Chaotic Market Alley"],["modern_glass_canyon","Modern Glass Canyon"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["scale_scope", "Scale & Scope", "Local", "Scale contrast cues and subject scale hint.", [
    f("scale_kind", "Scale cue", "select", { options: [["epic_tiny_figure","Epic Tiny Figure"],["monumental_architecture","Monumental Architecture"],["intimate_micro_world","Intimate Micro World"],["vast_horizon","Vast Horizon"],["colossal_shadow","Colossal Shadow"],["miniature_diorama","Miniature Diorama"]], onCard: true }),
    f("scale_subject_hint", "Scale subject hint", "text", { onCard: true, full: true }),
  ]],
  ["clean_plate", "Clean Plate Simplifier", "Local", "Clean plate / background simplification instructions.", [
    f("clean_level", "Clean level", "select", { options: [["clean_backdrop","Clean Backdrop"],["remove_people_props","Remove People/Props"],["minimal_empty_stage","Minimal Empty Stage"],["sky_plate_clean","Sky Plate Clean"]], onCard: true }),
    f("keep_ground_shadow", "Keep ground shadows", "check", { onCard: true }),
  ]],
  // Style & Mood (64-72)
  ["style_director", "Style Director", "Local", "Apply curated 42-style look, project canon style or custom style text.", [
    f("style_source", "Style source", "select", { options: [["curated","Curated style"],["project","Project canon"],["custom","Custom text"]], onCard: true }),
    f("curated_style_id", "Curated style", "style_pick", { onCard: true }),
    f("style_strength", "Style strength", "select", { options: [["light","Light"],["medium","Medium"],["strong","Strong"]], onCard: true }),
    f("curated_style_prompt", "Curated style prompt text", "textarea", {}),
    f("custom_style_prompt", "Custom style prompt", "textarea", {}),
  ]],
  ["director_voice", "Director / Movement Voice", "Local", "Auteur / film-movement visual voice and weight.", [
    f("voice_kind", "Director voice", "select", { options: [["neorealism","Neorealism"],["french_new_wave","French New Wave"],["tarkovsky_contemplative","Tarkovsky Contemplative"],["kubrick_formalism","Kubrick Formalism"],["wong_kar_wai","Wong Kar-Wai"],["fincher_precision","Fincher Precision"],["villeneuve_monumental","Villeneuve Monumental"],["kurosawa_geometry","Kurosawa Geometry"],["hitchcock_suspense","Hitchcock Suspense"],["expressionism","Expressionism"],["film_noir","Film Noir"],["slow_cinema","Slow Cinema"],["dogme95","Dogme 95"],["mumblecore_naturalism","Mumblecore Naturalism"],["neo_noir_cinema","Neo-Noir Cinema"],["humanist_naturalism","Humanist Naturalism"]], onCard: true }),
    f("voice_weight", "Voice weight", "select", { options: [["light_touch","Light Touch"],["balanced","Balanced"],["signature_strong","Signature Strong"]], onCard: true }),
  ]],
  ["genre_pack", "Genre Grammar Pack", "Local", "Genre visual grammar pack.", [
    f("genre_kind", "Genre", "select", { options: [["neo_noir","Neo Noir"],["folk_horror","Folk Horror"],["sci_fi_hard","Hard Sci-Fi"],["rom_com_warm","Warm Rom-Com"],["western_ombre","Western Ombre"],["psychological_thriller","Psychological Thriller"],["epic_fantasy","Epic Fantasy"],["crime_procedural","Crime Procedural"],["coming_of_age","Coming of Age"],["body_horror","Body Horror"],["noir_classic","Classic Noir"],["cosmic_horror","Cosmic Horror"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["decade_look", "Decade Film Look", "Local", "Period filmmaking era look.", [
    f("decade_kind", "Decade / era", "select", { options: [["1920s_silent","1920s Silent"],["1930s_monochrome","1930s Monochrome"],["1940s_noir","1940s Noir"],["1950s_technicolor","1950s Technicolor"],["1960s_new_wave","1960s New Wave"],["1970s_new_hollywood","1970s New Hollywood"],["1980s_neon_analog","1980s Neon Analog"],["1990s_grunge_16mm","1990s Grunge 16mm"],["2000s_early_digital","2000s Early Digital"],["2010s_dslr_naturalism","2010s DSLR Naturalism"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["mood_translator", "Mood Translator", "Local", "Translate core emotion into concrete visual cues.", [
    f("mood_emotion", "Core emotion", "select", { options: [["dread","Dread"],["euphoria","Euphoria"],["melancholy","Melancholy"],["tenderness","Tenderness"],["isolation","Isolation"],["nostalgia","Nostalgia"],["anxiety","Anxiety"],["serenity","Serenity"],["awe","Awe"],["foreboding","Foreboding"],["grief","Grief"]], onCard: true }),
    f("mood_custom", "Custom mood nuance", "text", { onCard: true, placeholder: "Optional extra mood note" }),
  ]],
  ["ref_legend_guard", "Reference Legend Guard", "Local", "Build <Picture N> reference legend and face-identity clause.", [
    f("expected_refs", "Expected ref count (0 = auto)", "range", { onCard: true, min: 0, max: 16, step: 1 }),
    f("restore_face_clause", "Restore face clause", "check", { onCard: true }),
  ]],
  ["style_canon_anchor", "Style & Canon Anchor", "Local", "Anchor project style or negative canon block at chosen end.", [
    f("anchor_source", "Anchor source", "select", { options: [["project_style","Project Style Prompt"],["project_negative","Project Negative"],["both_project_style_and_neg","Style + Negative"],["canon_blocks","Canon Blocks"]], onCard: true }),
    f("anchor_position", "Position", "select", { options: [["start","Start of prompt"],["end","End of prompt"]], onCard: true }),
    f("suppress_dup", "Suppress duplicates", "check", {}),
  ]],
  ["previz_adapter", "Previz Composition Adapter", "Local", "Preserve previz camera, positions and poses while targeting final look.", [
    f("pv_keep_camera", "Keep camera", "check", { onCard: true }),
    f("pv_keep_positions", "Keep positions", "check", { onCard: true }),
    f("pv_keep_scale", "Keep scale", "check", { onCard: true }),
    f("pv_keep_poses", "Keep poses", "check", {}),
    f("pv_change_target", "Change target description", "textarea", {}),
    f("strip_art_words", "Strip art keywords", "check", {}),
  ]],
  ["antiai_photoreal", "Anti-AI Photoreal Anchor", "Local", "Anchor authentic camera capture language for photoreal output.", [
    f("photo_anchor_level", "Photo anchor level", "select", { options: [["natural","Natural"],["documentary","Documentary Candid"],["hardcore_analog","Hardcore Analog"]], onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  // AI Writer & Adapters (73-81)
  ["ai_writer", "AI Prompt Writer", "AI", "LLM prompt writer shaping chain intent into model-ready prose.", [
    f("ai_mode", "AI mode", "select", { options: [["faithful","Faithful"],["cinematic","Cinematic"],["detailed","Detailed"],["concise","Concise"]], onCard: true }),
    f("ai_target_words", "Target words", "range", { onCard: true, min: 20, max: 400, step: 5 }),
    f("ai_target_model", "Target model style", "select", { options: [["auto","Auto (panel model)"],["flux","Flux (prose)"],["h3","MiniMax H3"],["sdxl_tag","Tag-Block (SDXL)"]], onCard: true }),
    f("ai_temp", "Temperature", "range", { min: 0, max: 1.5, step: 0.1 }),
    f("ai_custom_instruction", "Custom AI instruction", "textarea", {}),
  ]],
  ["ai_variations", "AI Variations Picker", "AI", "Generate controlled prompt variations along a chosen axis.", [
    f("variant_direction", "Variation axis", "select", { options: [["lighting_mood","Lighting & Mood"],["camera_composition","Camera & Composition"],["color_palette","Color Palette"],["lens_and_distance","Lens & Distance"]], onCard: true }),
    f("variant_index", "Variation #", "range", { onCard: true, min: 1, max: 8, step: 1 }),
    f("variant_count", "Total variants", "range", { onCard: true, min: 2, max: 8, step: 1 }),
    f("ai_target_words", "Target words", "range", { min: 20, max: 400, step: 5 }),
  ]],
  ["edit_adapter", "Edit Prompt Adapter", "Local+AI", "Adapt prompt for edit models (change + preserve clauses, optional AI).", [
    f("edit_strength_word", "Edit strength", "select", { options: [["subtle","Subtle"],["balanced","Balanced"],["bold","Bold"]], onCard: true }),
    f("change_focus", "Change focus", "text", { onCard: true, placeholder: "What specifically to change" }),
    f("edit_use_ai", "Use AI rewrite", "check", { onCard: true }),
    f("keep_subject", "Keep subject", "check", {}),
    f("keep_background", "Keep background", "check", {}),
    f("keep_face_identity", "Keep face identity", "check", {}),
  ]],
  ["h3_adapter", "H3 Prompt Adapter", "Local+AI", "Format prompt for MiniMax H3 image/video conventions.", [
    f("h3_kind", "H3 target", "select", { options: [["image","Image"],["video","Video"]], onCard: true }),
    f("h3_use_ai", "Use AI polish", "check", { onCard: true }),
    f("h3_preserve_tags", "Preserve tags", "check", { onCard: true }),
    f("h3_motion_line", "Motion line", "text", { full: true }),
    f("h3_sound_cue", "Sound cue", "text", { full: true }),
  ]],
  ["flux_adapter", "Flux Prose Adapter", "Local", "Convert weighted tags into natural Flux prose sentences.", [
    f("flux_flow_style", "Flow style", "select", { options: [["prose_paragraph","Natural Sentences"],["tags_prose","Clean Tag Flow"]], onCard: true }),
    f("flux_drop_tag_weights", "Drop tag weights", "check", { onCard: true }),
  ]],
  ["tag_adapter", "Tag-Block Adapter", "Local", "Format prompt as clean tag blocks with optional weights.", [
    f("tag_max_count", "Max tags", "range", { onCard: true, min: 5, max: 150, step: 5 }),
    f("tag_use_weights", "Use weights", "check", { onCard: true }),
    f("tag_quality_prefix", "Quality prefix", "text", { onCard: true, full: true }),
    f("flux_drop_tag_weights", "Strip old weights first", "check", {}),
  ]],
  ["video_motion_adapter", "Video Motion Adapter", "Local", "Prioritize camera vs subject motion and motion pace for video.", [
    f("vid_cam_priority", "Motion priority", "select", { options: [["camera_first","Camera Motion First"],["subject_first","Subject Motion First"]], onCard: true }),
    f("vid_motion_pace", "Motion pace", "select", { options: [["slow_deliberate","Slow Deliberate"],["natural_pace","Natural Pace"],["fast_energetic","Fast Energetic"],["still_locked","Still Locked"],["punchy_rhythm","Punchy Rhythm"]], onCard: true }),
    f("vid_audio_line", "Audio cue line", "text", { full: true }),
  ]],
  ["scene_context_writer", "Scene Context Writer", "AI", "Scene-context writer pulling location/TOD/shot into prompt via LLM.", [
    f("scw_focus", "Context focus", "select", { options: [["shot_accurate","Shot-Accurate"],["script_faithful","Script-Faithful"],["cinematic_beat","Cinematic Beat"],["atmospheric_expand","Atmospheric Expand"]], onCard: true }),
    f("scw_length", "Target words", "range", { onCard: true, min: 30, max: 300, step: 10 }),
  ]],
  ["local_expander", "Local Craft Expander", "Local", "Offline craft expansion adding sensory & photographic detail.", [
    f("local_richness", "Richness", "select", { options: [["light","Light"],["medium","Medium"],["rich","Rich"]], onCard: true }),
    f("local_category_hint", "Domain bank", "select", { options: [["cinematic","Cinematic"],["portrait","Portrait"],["landscape","Landscape"],["product","Product"]], onCard: true }),
  ]],
  // Guardrails & Pipeline (82-90)
  ["negative_builder", "Negative Prompt Builder", "Local", "Build negative prompt from anatomy/watermark/CGI toggles and custom terms.", [
    f("neg_anatomy", "Bad anatomy", "check", { onCard: true }),
    f("neg_text_watermark", "No text/watermark", "check", { onCard: true }),
    f("neg_cartoon_cgi", "No cartoon/CGI", "check", {}),
    f("neg_extra_people", "No extra people", "check", {}),
    f("neg_overexposed", "No overexposure", "check", {}),
    f("neg_unwanted_blur", "No blur", "check", {}),
    f("neg_mode", "Neg mode", "select", { options: [["merge","Merge"],["replace","Replace"]] }),
    f("neg_custom", "Custom negative terms", "textarea", { placeholder: "Extra comma-separated negatives…" }),
  ]],
  ["negative_merger", "Negative Prompt Merger", "Local", "Merge chain negative prompt with upstream negative cleanly.", [
    f("neg_mode", "Neg merge mode", "select", { options: [["merge","Merge"],["replace","Replace"]], onCard: true }),
    f("neg_include_base", "Include base neg", "check", { onCard: true }),
    f("neg_resolve_conflicts", "Resolve conflicts", "check", {}),
    f("neg_extra_text", "Extra negative text", "textarea", {}),
  ]],
  ["continuity_guard", "Story & Continuity Guard", "Local", "Scene continuity checks (time of day, INT/EXT, wardrobe) and autofix.", [
    f("cg_check_scene_tod", "Check time of day", "check", { onCard: true }),
    f("cg_check_wardrobe", "Check wardrobe", "check", { onCard: true }),
    f("cg_autofix", "Auto-fix", "check", { onCard: true }),
    f("cg_check_scene_intext", "Check INT/EXT", "check", {}),
    f("cg_inject_missing_canon", "Inject missing canon", "check", {}),
  ]],
  ["face_lock_guard", "Identity & Face Lock", "Local", "Append strict facial identity lock phrase.", [
    f("fl_include_names", "Include char names", "check", { onCard: true }),
    f("fl_strict_phrase", "Face-lock phrase", "textarea", { onCard: true }),
  ]],
  ["freeze_bake", "Freeze / Bake", "Local", "Freeze and bake current enhanced output so chain edits do not change it.", [
    f("frozen", "Frozen (baked)", "check", { onCard: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["token_budget", "Token Budget Trim", "Local", "Trim prompt to token budget by priority section order.", [
    f("token_budget_n", "Token budget", "range", { onCard: true, min: 30, max: 1000, step: 10 }),
    f("budget_priority_order", "Priority order CSV", "text", { onCard: true, full: true }),
  ]],
  ["english_normalizer", "English Normalizer", "Local+AI", "Normalize English grammar and flow locally or via LLM.", [
    f("norm_mode", "Normalize mode", "select", { options: [["local","Local Rules"],["ai","AI Rewrite"]], onCard: true }),
    f("norm_fix_articles", "Fix articles & grammar", "check", { onCard: true }),
  ]],
  ["probe_viewer", "Probe Viewer", "Local", "Passthrough inspection node — shows chain IN and OUT for debugging.", [
    f("base_text", "Probe test input override", "text", { onCard: true, placeholder: "Optional test text override", full: true }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
  ["branch_stamp", "Branch Label Stamp", "Local", "Stamp a named branch label on the prompt chain output.", [
    f("branch_label", "Branch label", "text", { onCard: true, placeholder: "Branch A" }),
    f("base_position", "Input merge", "select", { options: [["fallback","Fallback (if input empty)"],["prepend","Prepend before input"],["append","Append after input"]], onCard: true }),
  ]],
];

export const PROMPT_ENH_NODES = RAW_NODES.map((row, i) => {
  const [id, name, badge, desc, fields] = row;
  const num = i + 1;
  const group = Math.floor(i / 9);
  const gcol = GROUP_COLORS[group];
  return { id, num, name, group, groupLabel: PROMPT_ENH_GROUPS[group], badge, desc, color: gcol.bg, accent: gcol.accent, fields };
});

export function getEnhDef(subtype) {
  return PROMPT_ENH_NODES.find(d => d.id === subtype) || PROMPT_ENH_NODES[0];
}

export function defaultPeParams() {
  return { ...PE_PARAM_DEFAULTS };
}

export function defaultPeParamsFor(subtype) {
  const p = defaultPeParams();
  p.subtype = subtype || 'prompt_builder';
  return p;
}

function safeParseJson(s) {
  if (!s || typeof s !== 'string') return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function readEnhParams(node) {
  const parsed = safeParseJson(node && node.body);
  const def = getEnhDef(parsed.subtype);
  const merged = Object.assign({}, defaultPeParams(), parsed, { subtype: (parsed.subtype || def.id || 'prompt_builder') });
  return merged;
}

export function writeEnhBody(params) {
  return JSON.stringify(params || defaultPeParams());
}

export function enhCategoryChildrenItems(callback) {
  return PROMPT_ENH_GROUPS.map((label, gi) => ({
    label,
    icon: 'spark',
    children: PROMPT_ENH_NODES.filter(d => d.group === gi).map(d => ({
      label: d.name,
      icon: 'spark',
      subtitle: `#${d.num} · ${d.badge} — ${d.desc}`,
      action: () => { if (callback) callback(d.id, d); },
    })),
  }));
}

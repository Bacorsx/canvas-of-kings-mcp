extends SceneTree
## Puente entre el servidor MCP y Canvas of Kings.
## Se ejecuta DENTRO de la app con: CanvasOfKings.exe --script bridge.gd [-- <carpeta_ipc>]
## No modifica ningún archivo del juego. Se comunica por archivos JSON en <carpeta_ipc>.

var ipc := ""
var SDB; var ODB; var DATA; var GLB; var ML; var STEAM
var source: Node3D
var ready_ok := false
var busy := false
var busy_id := ""
var poll := 0.0
var beat := 0.0
var elements := {}          # id -> {node, kind, what, label}
var next_id := 1
var opened := false
var not_found := []
var loading := {}           # trazados que la app aún está cargando
var last_nodes := 0
var images_dirty := false

func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	# Sin argumentos (p. ej. desde un acceso directo de Steam) usa la misma carpeta que el servidor MCP.
	ipc = args[0] if not args.is_empty() else OS.get_environment("TEMP").replace("\\", "/").path_join("canvas-of-kings-mcp")
	DirAccess.make_dir_recursive_absolute(ipc)
	for f in ["ready.json", "request.json"]:
		if FileAccess.file_exists(ipc.path_join(f)): DirAccess.remove_absolute(ipc.path_join(f))
	# La escena debe existir desde el primer fotograma: los autoloads de la app la dan por hecha.
	var scene: Node = load("res://Source/source.tscn").instantiate()
	root.add_child(scene)
	current_scene = scene
	_boot()

func _boot() -> void:
	await process_frame
	SDB = root.get_node("SettingsDB"); ODB = root.get_node("ObjectDB")
	DATA = root.get_node("Data"); GLB = root.get_node("Global")
	ML = root.get_node("MapLayers"); STEAM = root.get_node("GlobalSteam")
	while GLB.source == null or GLB.ui == null or GLB.timer_autosave == null:
		await process_frame
	for i in 10: await process_frame
	source = GLB.source
	# Ventana normal en lugar de pantalla completa exclusiva (sin tocar los ajustes guardados).
	DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)
	DisplayServer.window_set_size(Vector2i(1280, 720))
	DisplayServer.window_set_title("Canvas of Kings - MCP")
	GLB.timer_autosave.stop()   # no rotar los autosaves del usuario
	DATA.project_opened.connect(_on_opened)
	ready_ok = true
	_write("ready.json", {"pid": OS.get_process_id(), "version": str(DATA.version), "steam_owned": STEAM.is_owned})
	print("[bridge] listo")

func _on_opened(state: bool, objs: Array, paths: Array) -> void:
	opened = state
	not_found = objs + paths
	set_meta("open_done", true)

func _process(delta: float) -> bool:
	if not ready_ok: return false
	_steady_fps()
	beat += delta
	if beat > 2.0:
		beat = 0.0
		_write("heartbeat.json", {"t": Time.get_unix_time_from_system(), "busy": busy})
	poll += delta
	if poll < 0.05: return false
	poll = 0.0
	var p := ipc.path_join("request.json")
	if not FileAccess.file_exists(p): return false
	var txt := FileAccess.get_file_as_string(p)
	DirAccess.remove_absolute(p)
	var req = JSON.parse_string(txt)
	if typeof(req) != TYPE_DICTIONARY: return false
	_run(req)
	return false

## La app o Windows pueden frenar una ventana tapada o sin foco a ~1 fps, y cada operación espera fotogramas.
## Solo afecta a esta ventana y no se guarda en los ajustes.
func _steady_fps() -> void:
	var vs := DisplayServer.window_get_vsync_mode()
	if Engine.max_fps == 60 and vs == DisplayServer.VSYNC_DISABLED and not OS.low_processor_usage_mode: return
	print("[bridge] ritmo: max_fps=%d vsync=%d bajo_consumo=%s foco=%s" % [Engine.max_fps, vs, OS.low_processor_usage_mode, DisplayServer.window_is_focused()])
	Engine.max_fps = 60
	OS.low_processor_usage_mode = false
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)

func _run(req: Dictionary) -> void:
	busy = true
	busy_id = str(req.get("id", ""))
	var res = await _dispatch(str(req.get("cmd", "")), req.get("args", {}))
	busy = false
	_write("response-%s.json" % str(req["id"]), res)

func _write(name: String, data) -> void:
	var final := ipc.path_join(name)
	var f := FileAccess.open(final + ".tmp", FileAccess.WRITE)
	if f == null: return
	f.store_string(JSON.stringify(data)); f.close()
	DirAccess.rename_absolute(final + ".tmp", final)

func _err(m: String) -> Dictionary: return {"ok": false, "error": m}

func _dispatch(cmd: String, a: Dictionary) -> Dictionary:
	match cmd:
		"status": return _status()
		"catalog": return _catalog()
		"icons": return _icons(a)
		"new": return await _new(a)
		"open": return await _open(a)
		"save": return await _save(a)
		"add": return await _add(a)
		"remove": return await _remove(a)
		"list": return _list(a)
		"environment": return _environment(a)
		"grid": return await _grid(a)
		"render": return await _render(a)
		"quit":
			_later_quit()
			return {"ok": true}
	return _err("comando desconocido: " + cmd)

func _later_quit() -> void:
	await create_timer(0.4).timeout
	OS.kill(OS.get_process_id())   # el cierre normal de la app falla con --script

func _frames(n: int) -> void:
	for i in n: await RenderingServer.frame_post_draw

# ---------- estado / catálogo ----------
func _status() -> Dictionary:
	return {"ok": true, "version": str(DATA.version), "project": DATA.current_project_path,
		"objects": source.get_objects().size(), "paths": source.get_paths().size(),
		"labels": source.get_deco_text_labels().size(), "camera_max": [SDB.camera_max.x, SDB.camera_max.y]}

func _key(e: Dictionary, v: int) -> String:
	var k = e.find_key(v)
	return str(k) if k != null else str(v)

func _catalog() -> Dictionary:
	var objs := []
	for s in ODB.object_scenes_sorted:
		var idx := 0
		for i in s["scenes"]:
			var inst = i["scene"].instantiate()
			var fr = inst.get("selector_frame")
			var o := {"type": _key(ODB.OBJECT_TYPE, int(s["object_type"])), "type_id": int(s["object_type"]), "index": idx,
				"name": str(i["name"]), "terms": str(i["search_terms"]), "path": i["scene"].get_path(),
				"steam_file_id": int(i["steam_file_id"])}
			if typeof(fr) == TYPE_VECTOR2: o["frame"] = [snappedf(fr.x, 0.01), snappedf(fr.y, 0.01)]
			inst.free()
			objs.append(o)
			idx += 1
	var paths := []
	for s in ODB.path_scenes_sorted:
		var pi = ODB.get_path_info_by_path_type(int(s["path_type"]))
		paths.append({"type": _key(ODB.PATH_TYPE, int(s["path_type"])), "type_id": int(s["path_type"]), "name": str(s["name"]),
			"area": pi.is_plot or pi.is_room or pi.is_land or pi.is_district, "room": pi.is_room, "water": pi.is_water,
			"path": s["scene"].get_path()})
	var walls := []
	for w in ODB.wall_object_types_with_pillar_types: walls.append(_key(ODB.OBJECT_TYPE, int(w["object_type"])))
	return {"ok": true, "objects": objs, "paths": paths, "walls": walls,
		"floors": ODB.FLOOR_TYPE.keys(), "edges": ODB.EDGE_TEXTURE_TYPE.keys(), "layouts": ODB.DISTRICT_LAYOUT_TYPE.keys(),
		"environments": _env_names()}

## Hoja de miniaturas (en el orden pedido) para que el modelo pueda ver los objetos.
func _icons(a: Dictionary) -> Dictionary:
	var want: Array = a["paths"]
	var cell := 128
	var cols: int = int(a.get("columns", 8))
	var sheet := Image.create(cols * cell, int(ceil(want.size() / float(cols))) * cell, false, Image.FORMAT_RGBA8)
	sheet.fill(Color(0.45, 0.5, 0.42))
	var by_path := {}
	for s in ODB.object_scenes_sorted:
		for i in s["scenes"]: by_path[i["scene"].get_path()] = i["icon"]
	for n in want.size():
		var tex = by_path.get(want[n])
		if tex == null: continue
		var im: Image = tex.get_image()
		if im == null or im.is_empty(): continue
		im = im.duplicate()
		if im.is_compressed(): im.decompress()
		im.convert(Image.FORMAT_RGBA8)
		im.resize(cell - 8, cell - 8)
		sheet.blend_rect(im, Rect2i(0, 0, cell - 8, cell - 8), Vector2i((n % cols) * cell + 4, (n / cols) * cell + 4))
	var p := str(a["path"]).replace("\\", "/")
	sheet.convert(Image.FORMAT_RGB8)
	return {"ok": sheet.save_png(p) == OK, "path": p}

# ---------- proyecto ----------
func _forget() -> void:
	elements.clear(); next_id = 1

func _new(a: Dictionary) -> Dictionary:
	GLB.reset_all()
	await _frames(3)
	DATA.current_project_path = ""; DATA.current_project_name = ""
	_forget()
	if a.has("environment"): 
		var r = _environment(a["environment"])
		if not r["ok"]: return r
	if a.has("grid"): return await _grid(a["grid"])
	return {"ok": true}

func _open(a: Dictionary) -> Dictionary:
	var p := str(a["path"]).replace("\\", "/")
	if not FileAccess.file_exists(p): return _err("no existe el archivo: " + p)
	_forget(); set_meta("open_done", false)
	# "project_opened" llega antes de que salas y parcelas terminen de cargar sus objetos:
	# cada trazado avisa con su propia señal is_loaded. Guardar antes escribiría el mapa a medias.
	loading.clear()
	node_added.connect(_track_loading)
	DATA.open_project(p)
	while get_meta("open_done") != true: await process_frame
	node_added.disconnect(_track_loading)
	var last := -1
	var t := Time.get_ticks_msec()
	while opened:
		for n in loading.keys():
			if not is_instance_valid(n): loading.erase(n)
		if loading.is_empty(): break
		if loading.size() != last or get_node_count() != last_nodes:
			last = loading.size(); last_nodes = get_node_count(); t = Time.get_ticks_msec()
		if Time.get_ticks_msec() - t > 30000:
			return _err("%d trazados no terminaron de cargar; no guardes sobre este archivo" % loading.size())
		await process_frame
	await _frames(10)
	_scan()
	return {"ok": opened, "missing": not_found, "status": _status()}

func _track_loading(n: Node) -> void:
	if n is Node3D and n.has_signal("is_loaded") and n.has_method("save_data") and n.get("main_points") != null:
		loading[n] = true
		n.connect("is_loaded", func(_p = null, _a = null, _b = null): loading.erase(n), CONNECT_ONE_SHOT)

func _save(a: Dictionary) -> Dictionary:
	var p := str(a["path"]).replace("\\", "/")
	# la app descarta al guardar los objetos que aún no se han volcado al multimesh
	var pending := 1
	var tries := 0
	while pending > 0 and tries < 60:
		pending = 0
		for o in source.get_objects():
			if o.is_in_multimesher == false: pending += 1
		tries += 1
		await _frames(1)
	DATA.save_project(p)
	return {"ok": FileAccess.file_exists(p), "path": p, "unsaved_objects": pending}

# ---------- elementos ----------
func _reg(node: Node3D, kind: String, what: String, label := "") -> String:
	var id := "e%d" % next_id
	next_id += 1
	elements[id] = {"node": node, "kind": kind, "what": what, "label": label}
	return id

func _known(n: Node3D) -> bool:
	for id in elements:
		if is_instance_valid(elements[id]["node"]) and elements[id]["node"] == n: return true
	return false

func _obj_name(n: Node3D) -> String:
	var nm = ODB.get_object_name_by_scene_path(n.get_scene_file_path())
	return str(nm) if nm != null and str(nm) != "" else _key(ODB.OBJECT_TYPE, int(n.object_type))

func _scan() -> void:
	for o in source.get_objects():
		if not o.is_queued_for_deletion() and not _known(o): _reg(o, "object", _obj_name(o))
	for p in source.get_paths():
		if not p.is_queued_for_deletion() and not _known(p) and p.get_main_points().size() > 1: _reg(p, "path", _key(ODB.PATH_TYPE, int(p.path_type)))
	for im in source.get_deco_images():
		if not im.is_queued_for_deletion() and not _known(im): _reg(im, "image", str(im.bg_image_path).get_file())
	for l in source.get_deco_text_labels():
		if is_instance_valid(l) and not l.is_queued_for_deletion() and not _known(l): _reg(l, "label", str(l.element_data["text"]))

func _list(a: Dictionary) -> Dictionary:
	_scan()
	var out := []
	for id in elements.keys():
		var e = elements[id]
		if not is_instance_valid(e["node"]) or e["node"].is_queued_for_deletion():
			elements.erase(id); continue
		if a.has("kind") and a["kind"] != e["kind"]: continue
		var d := {"id": id, "kind": e["kind"], "what": e["what"]}
		if e["label"] != "": d["tag"] = e["label"]
		if e["kind"] == "path":
			var pts := []
			for p in e["node"].get_main_points(): pts.append([snappedf(p.x, 0.01), snappedf(p.y, 0.01)])
			d["points"] = pts
		else:
			var gp: Vector3 = e["node"].global_position
			d["x"] = snappedf(gp.x, 0.01); d["y"] = snappedf(gp.z, 0.01)
			d["rotation"] = snappedf(-e["node"].rotation_degrees.y, 0.1)
		out.append(d)
	return {"ok": true, "elements": out}

func _remove(a: Dictionary) -> Dictionary:
	var done := []; var missing := []
	for id in a.get("ids", []):
		if elements.has(id) and is_instance_valid(elements[id]["node"]):
			var n = elements[id]["node"]
			if elements[id]["kind"] == "label": n.delete(false)
			else: n.delete(false, false)
			elements.erase(id); done.append(id)
		else: missing.append(id)
	await _frames(3)
	return {"ok": true, "removed": done, "not_found": missing}

func _layer(name: String) -> int:
	for l in ML.map_layers:
		if l.layer_name == name: return int(l.idx)
	var idx: int = int(ML.last_idx) + 1
	ML.load_data({"last_idx": idx, "map_layers": [{"idx": idx, "name": name}]})
	GLB.ui.load_data_map_layers()
	return idx

func _add(a: Dictionary) -> Dictionary:
	var results := []
	var n := 0
	for it in a.get("items", []):
		var r: Dictionary
		match str(it.get("kind", "")):
			"object": r = _add_object(it)
			"path": r = await _add_path(it)
			"label": r = _add_label(it)
			"image": r = _add_image(it)
			_: r = {"error": "kind desconocido: " + str(it.get("kind"))}
		results.append(r)
		n += 1
		if n % 40 == 0: await _frames(1)
	if images_dirty:
		images_dirty = false
		DATA.update_global_shader_parameter_deco_images_texs()
	await _frames(4)
	# las salas y parcelas pueblan sus objetos de forma asíncrona
	if a.get("settle", false): await create_timer(0.8).timeout
	return {"ok": true, "results": results}

func _add_object(it: Dictionary) -> Dictionary:
	var info: Dictionary = ODB.get_object_scene_info(int(it["type_id"]), str(it["path"]), false, int(it.get("steam_file_id", -1)))
	if info.is_empty(): return {"error": "objeto no disponible: " + str(it["path"])}
	var s := float(it.get("scale", 1.0))
	var d := {"filename": it["path"], "object_type": int(it["type_id"]), "position_x": float(it["x"]), "position_z": float(it["y"]),
		"rotation_y": -float(it.get("rotation", 0.0)), "scale_x": s, "scale_y": s, "scale_z": s,
		"height_changing_position_y": float(it.get("height", 0.0))}
	if it.has("color"):   # luz o humo individual
		var c := Color.from_string(str(it["color"]), Color(1, 0.6, 0.2))
		d["type"] = 1; d["color"] = c.to_html(); d["alpha"] = float(it.get("intensity", 1.0))
	if str(it.get("layer", "")) != "": d["assigned_map_layer_idx"] = _layer(str(it["layer"]))
	var node: Node3D = ODB.spawn_object_from_info(info)
	source.add_object(node)
	node.load_data(d)
	node.auto_placing_is_loading = false
	return {"id": _reg(node, "object", str(info["name"]), str(it.get("tag", "")))}

func _handles(pts: Array, closed: bool, smooth: bool, forced: bool) -> Array:
	var out := []
	var n := pts.size()
	for i in n:
		var prev: Vector2 = pts[i - 1] if i > 0 else (pts[n - 1] if closed else pts[0])
		var nxt: Vector2 = pts[i + 1] if i < n - 1 else (pts[0] if closed else pts[n - 1])
		var h := Vector2.ZERO
		if smooth:
			var t := (nxt - prev)
			var l: float = min(pts[i].distance_to(prev) if pts[i] != prev else INF, pts[i].distance_to(nxt) if pts[i] != nxt else INF)
			if t.length() > 0.001 and l != INF: h = -t.normalized() * l * 0.33
		elif forced and nxt != prev:
			h = -(nxt - prev).normalized() * 0.02
		out.append({"point": pts[i], "handle_in": h, "handle_out": -h})
	return out

func _add_path(it: Dictionary) -> Dictionary:
	var type := int(it["type_id"])
	var pts := []
	for p in it["points"]:
		var v := Vector2(float(p[0]), float(p[1]))
		if pts.is_empty() or pts.back().distance_to(v) > 0.01: pts.append(v)
	var pi = ODB.get_path_info_by_path_type(type)
	var area: bool = pi.is_plot or pi.is_room or pi.is_land or pi.is_district
	var closed: bool = area or bool(it.get("closed", false))
	if closed and pts.size() > 1 and pts[0].distance_to(pts.back()) < 0.01: pts.pop_back()
	if pts.size() < (3 if closed else 2): return {"error": "faltan puntos"}
	var path: Node3D = ODB.get_new_instance_by_path_type(type)
	if path == null: return {"error": "tipo de trazado no disponible"}
	path = source.get_add_path(path)
	path.is_placing = false
	path.height_changing_position_y = float(it.get("height", 0.0))
	if pi.is_room:
		if it.has("floor"): path.set_texture_type(ODB.get_texture_type_by_room_floor_floor_type(ODB.FLOOR_TYPE[it["floor"]]))
		if it.has("wall"): path.line_object_type = ODB.OBJECT_TYPE[it["wall"]]
		path.create_deco_objects = bool(it.get("furnish", true))
		path.has_no_border = bool(it.get("no_walls", false))
	elif path.has_method("set_surface_texture_type"):
		if it.has("floor"): path.set_surface_texture_type(ODB.FLOOR_TYPE[it["floor"]])
		if it.has("edge"): path.set_edge_texture_type(ODB.EDGE_TEXTURE_TYPE[it["edge"]])
	elif path.has_method("set_layout_type") and it.has("layout"):
		path.layout_type = ODB.DISTRICT_LAYOUT_TYPE[it["layout"]]
	if it.has("water_color") and pi.is_water:
		path.is_individual = true
		path.water_color = Color.from_string(str(it["water_color"]), Color(0.1, 0.5, 0.78))
	var old_limits: bool = SDB.extended_object_limits
	SDB.extended_object_limits = true   # solo en memoria: permite anchos fuera del rango normal
	await _frames(1)
	var forced: bool = pi.always_has_in_out_handles or pi.is_water
	var smooth: bool = bool(it.get("smooth", forced and not pi.is_room))
	path.recreate_by_brusher(_handles(pts, closed, smooth, forced), smooth or forced)
	await _frames(1)
	if closed and not area and path.is_closed == false:
		path.is_closable = true
		path.close_or_open_path(false)
	if it.has("width"):
		var wd := float(it["width"])
		if path.get("width") != null: path.width = wd              # caminos, muelles y escaleras
		for li in path.lines_custom_scales.size(): path.lines_custom_scales[li] = wd   # tejados
		for po in path.points_objects:
			if po != null and po.has_method("set_scale_custom_x"): po.set_scale_custom_x(wd)
	SDB.extended_object_limits = old_limits
	path.check_if_is_ok()
	if not pi.is_room:   # las salas ya se construyen enteras al cerrarse
		path.update_everything(false)
		path._on_timer_update_line_objects_timeout(false)
		path.update_area_objects()
	if path.is_selection_surface_drawn == true: path.reset_selection_surface()
	if str(it.get("layer", "")) != "":
		var li := _layer(str(it["layer"]))
		ML.add_path_to_layer(path, null, ML.get_map_layer_by_idx(li))
	await _frames(1)
	if path.is_ok == false:
		var why := []
		for f in ["is_ok_lines_ok", "is_ok_area_ok", "is_ok_area_populate_ok", "is_ok_main_points_ok", "is_ok_border_points_ok", "is_ok_path_length_ok"]:
			if path.get(f) == false: why.append(f)
		path.delete(false, false)
		return {"error": "la app rechaza esta forma: " + ", ".join(why), "max_area": path.get("max_area_size")}
	return {"id": _reg(path, "path", _key(ODB.PATH_TYPE, type), str(it.get("tag", "")))}

func _add_label(it: Dictionary) -> Dictionary:
	var node: Node3D = ODB.get_deco_text_label_scene().instantiate()
	source.add_deco_text_label(node)
	var d := {"position_x": float(it["x"]), "position_z": float(it["y"]), "rotation_y": -float(it.get("rotation", 0.0)),
		"text": str(it["text"]), "font_size": float(it.get("size", 24))}
	if it.has("color"): d["text_color"] = Color.from_string(str(it["color"]), Color.BLACK).to_html()
	if it.has("background"): d["bg_color"] = Color.from_string(str(it["background"]), Color(1, 1, 1, 0.6)).to_html()
	if it.has("frame"): d["show_frame"] = bool(it["frame"])
	if str(it.get("layer", "")) != "": d["assigned_map_layer_idx"] = _layer(str(it["layer"]))
	node.load_data(d)
	return {"id": _reg(node, "label", str(it["text"]), str(it.get("tag", "")))}

## Imagen decorativa nativa de la app. width/height en unidades de mundo.
func _add_image(it: Dictionary) -> Dictionary:
	var p := str(it["path"]).replace("\\", "/")
	var before: int = DATA.deco_images_images_infos.size()
	DATA.is_project_loading = true   # evita que la app abra su diálogo de importación
	var idx: int = DATA.get_deco_image_image_idx_in_sampler2DArray(p, false)
	DATA.is_project_loading = false
	if idx < 0: return {"error": "no se pudo leer la imagen: " + p}
	if DATA.deco_images_images_infos.size() != before: images_dirty = true
	var info: Dictionary = DATA.deco_images_images_infos[idx]
	var node: Node3D = ODB.get_deco_image_scene().instantiate()
	source.add_deco_image(node)
	var d := {"position_x": float(it["x"]), "position_y": float(it.get("height_y", 0.0)), "position_z": float(it["y"]),
		"rotation_y": -float(it.get("rotation", 0.0)), "scale_x": 1.0, "scale_z": 1.0, "bg_image_path": p,
		"bg_alpha": float(it.get("alpha", 1.0)), "shadow_enabled": false, "keep_scale_ratio": false,
		"is_high_render_priority": bool(it.get("on_top", false)),
		"image_size_x": info["image_size"].x, "image_size_y": info["image_size"].y,
		"image_size_after_resize_x": info["image_size_after_resize"].x, "image_size_after_resize_y": info["image_size_after_resize"].y}
	if str(it.get("layer", "")) != "": d["assigned_map_layer_idx"] = _layer(str(it["layer"]))
	node.load_data(d)
	node.set_bg_image_by_idx(idx)
	node.after_load_data()
	node.scale.x = float(it["width"]) / (node.selector_frame.x * 2.0)
	node.scale.z = float(it["height"]) / (node.selector_frame.y * 2.0)
	return {"id": _reg(node, "image", p.get_file(), str(it.get("tag", "")))}

# ---------- ambiente / rejilla ----------
func _env_names() -> Array:
	return ["reset", "printer", "sepia", "grey", "night", "warm", "funky", "fog", "winter"]

func _environment(a: Dictionary) -> Dictionary:
	var env: Dictionary = GLB.ui.save_data_environment()
	if a.has("template"):
		if not _env_names().has(a["template"]): return _err("plantilla desconocida: " + str(a["template"]))
		env.merge(SDB.get("environment_template_" + str(a["template"])), true)
	for k in a.get("values", {}):
		if not env.has(k): return _err("ajuste de ambiente desconocido: " + str(k))
		var v = a["values"][k]
		if str(k).ends_with("_color"): v = Color.from_string(str(v), Color.WHITE).to_html()
		env[k] = v
	GLB.ui.load_data_environment(env)
	return {"ok": true, "environment": GLB.ui.save_data_environment()}

func _grid(a: Dictionary) -> Dictionary:
	var g: Dictionary = GLB.ui.save_data_map_settings()
	var enabled := bool(a.get("enabled", true))
	g["map_area_enabled"] = enabled; g["grid_enabled"] = enabled and bool(a.get("show_lines", true))
	g["map_export_is_digital"] = true; g["fit_tile_size"] = true
	g["grid_position_x"] = float(a.get("x", 0.0)); g["grid_position_y"] = float(a.get("y", 0.0))
	g["digital_columns"] = str(int(a.get("columns", 30))); g["digital_rows"] = str(int(a.get("rows", 20)))
	g["digital_grid_tile_size"] = str(int(a.get("tile_pixels", 70)))
	g["grid_style"] = 1 if a.get("hex", false) else 0
	if a.has("color"): g["grid_color"] = Color.from_string(str(a["color"]), Color(0, 0, 0, 0.4)).to_html()
	g["grid_size_scale"] = 1.0
	GLB.ui.load_data_map_settings(g)
	await _frames(1)
	if a.has("tile_units"):
		var cur: Vector2 = GLB.gridder.grid_size
		g["grid_size_scale"] = float(a["tile_units"]) * float(g["digital_rows"]) / (cur.y * 0.2)
		GLB.ui.load_data_map_settings(g)
		await _frames(1)
	return {"ok": true, "area": _area()}

func _area() -> Dictionary:
	var gr = GLB.gridder
	var sz: Vector2 = gr.grid_size * 0.2 * gr.grid_size_scale
	return {"enabled": gr.map_area_enabled, "x": gr.global_position.x, "y": gr.global_position.z, "width": snappedf(sz.x, 0.01), "height": snappedf(sz.y, 0.01)}

# ---------- render ----------
func _render(a: Dictionary) -> Dictionary:
	var ar := _area()
	var w := float(a.get("width", ar["width"])); var h := float(a.get("height", ar["height"]))
	var cx := float(a.get("x", ar["x"])); var cy := float(a.get("y", ar["y"]))
	var px := int(a.get("pixels", 1280))
	var size := Vector2i(px, int(round(px * h / w))) if w >= h else Vector2i(int(round(px * w / h)), px)
	var vp: SubViewport = GLB.sub_viewport_export
	var cam: Camera3D = vp.get_camera_3d()
	var frame_vis: bool = GLB.gridder.map_area_frame.visible
	var birds = GLB.environment_ai
	birds.show_birds(false)
	# la app ajusta detalle y visibilidad segun el zoom de la camara principal
	GLB.main_camera.set_camera_position_2d(Vector2(cx, cy))
	SDB.camera_zoom = h
	await _frames(4)
	GLB.gridder.map_area_frame.visible = false
	vp.size = size
	cam.global_transform = GLB.main_camera.global_transform
	cam.global_position.x = cx; cam.global_position.z = cy
	cam.rotation_degrees.y = 0.0
	cam.size = h
	GLB.decorator_export.init_by_open()
	vp.render_target_clear_mode = SubViewport.CLEAR_MODE_ALWAYS
	vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	await _frames(3)
	var img: Image = vp.get_texture().get_image()
	vp.render_target_update_mode = SubViewport.UPDATE_DISABLED
	GLB.gridder.map_area_frame.visible = frame_vis
	vp.size = Vector2i(2, 2)
	GLB.decorator_export.reset()
	birds.show_birds(true)
	if img == null: return _err("no se pudo leer la imagen")
	img.convert(Image.FORMAT_RGB8)
	var p := str(a["path"]).replace("\\", "/")
	DirAccess.make_dir_recursive_absolute(p.get_base_dir())
	var e: int = img.save_jpg(p, 0.88) if p.get_extension().to_lower() in ["jpg", "jpeg"] else img.save_png(p)
	if e != OK: return _err("no se pudo guardar la imagen (error %d)" % e)
	return {"ok": true, "path": p, "pixels": [size.x, size.y], "region": {"x": cx, "y": cy, "width": w, "height": h}}

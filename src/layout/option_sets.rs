use super::{LayoutOption, Node};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Sets(BTreeMap<String, Vec<Patch>>);

#[derive(Clone, Debug, PartialEq)]
struct Patch {
    id: String,
    fields: Vec<(Vec<String>, Value)>,
}

pub(crate) struct Projection {
    pub(crate) tree: Node,
    pub(crate) unavailable: Value,
    applied: Vec<Patch>,
    suppressed: Vec<Suppression>,
    missing_blocks: BTreeMap<String, String>,
}

#[derive(PartialEq, Eq)]
enum Suppression {
    Block(String),
    Float(String),
}

impl Sets {
    pub(super) fn read(raw: &Value, option: &LayoutOption) -> Result<Self, String> {
        let values = raw.as_object().ok_or("set must be an object")?;
        values
            .iter()
            .map(|(value, nodes)| {
                let valid = match option {
                    LayoutOption::Switch { .. } => matches!(value.as_str(), "off" | "on"),
                    LayoutOption::Choice { choices, .. } => {
                        choices.iter().any(|choice| &choice.value == value)
                    }
                };
                if !valid {
                    return Err(format!("set has an unknown value {value:?}"));
                }
                let nodes = nodes
                    .as_object()
                    .ok_or_else(|| format!("set {value:?} must map node ids to fields"))?;
                let patches = nodes
                    .iter()
                    .map(|(id, raw)| {
                        let mut fields = Vec::new();
                        read_fields(raw, &mut Vec::new(), &mut fields)
                            .map_err(|error| format!("set {value:?}, node {id:?}: {error}"))?;
                        Ok(Patch {
                            id: id.clone(),
                            fields,
                        })
                    })
                    .collect::<Result<_, String>>()?;
                Ok((value.clone(), patches))
            })
            .collect::<Result<_, _>>()
            .map(Self)
    }

    pub(super) fn remove_target(&mut self, id: &str, raw: &mut Value) {
        for (value, patches) in &mut self.0 {
            patches.retain(|patch| patch.id != id);
            if let Some(nodes) = raw["set"][value].as_object_mut() {
                nodes.remove(id);
            }
        }
    }

    pub(super) fn validate(&self, root: &Node) -> Result<(), String> {
        for (value, patches) in &self.0 {
            for patch in patches {
                let id = &patch.id;
                let mut targets = root
                    .walk()
                    .into_iter()
                    .filter(|node| !id.is_empty() && node.id == *id);
                let target = targets
                    .next()
                    .ok_or_else(|| format!("set {value:?}: unknown node {id:?}"))?;
                if targets.next().is_some() {
                    return Err(format!("set {value:?}: ambiguous node {id:?}"));
                }
                patch
                    .edit(&mut target.clone())
                    .map_err(|error| format!("set {value:?}, node {id:?}: {error}"))?;
            }
        }
        Ok(())
    }
}

type Field = (Vec<String>, Value);

fn read_fields(raw: &Value, path: &mut Vec<String>, fields: &mut Vec<Field>) -> Result<(), String> {
    let object = raw.as_object().ok_or_else(|| {
        if path.is_empty() {
            "node fields must be an object".into()
        } else {
            format!("{} must be an object", path.join("."))
        }
    })?;
    for (name, value) in object {
        let parents: Vec<&str> = path.iter().map(String::as_str).collect();
        let branch = matches!(
            (parents.as_slice(), name.as_str()),
            ([], "content") | (["content"], "pane") | (["content", "pane"], "header")
        );
        let allowed = match (parents.as_slice(), name.as_str()) {
            (
                [],
                "hidden"
                | "size"
                | "default_size"
                | "min"
                | "max"
                | "background"
                | "border"
                | "radius"
                | "corners"
                | "shadow"
                | "padding"
                | "focus"
                | "gap"
                | "divider"
                | "font"
                | "font_size"
                | "font_weight"
                | "font_weight_bold"
                | "terminal_line_height"
                | "terminal_cell_width"
                | "terminal_scroll_speed"
                | "ui_font"
                | "terminal_padding"
                | "terminal_opacity"
                // Does nothing since the window has one style; copied layouts still set it.
                | "pane_line",
            ) => true,
            (
                ["content", "pane"],
                "gap" | "background" | "shadow" | "border" | "focus" | "focus_lone" | "veil"
                | "radius" | "corners" | "lone",
            ) => true,
            (
                ["content", "pane", "header"],
                "height" | "position" | "reveal" | "program_background",
            ) => true,
            _ => false,
        };
        path.push(name.clone());
        if branch {
            if !value.as_object().is_some_and(|object| !object.is_empty()) {
                return Err(format!("{} must contain fields", path.join(".")));
            }
            read_fields(value, path, fields)?;
        } else if allowed {
            if value.is_null() && matches!(name.as_str(), "hidden" | "lone" | "program_background")
            {
                return Err(format!("{} must be a boolean", path.join(".")));
            }
            validate_literal(path, value)
                .map_err(|error| format!("{}: {error}", path.join(".")))?;
            fields.push((path.clone(), value.clone()));
        } else {
            return Err(format!("field {} cannot be set", path.join(".")));
        }
        path.pop();
    }
    Ok(())
}

fn validate_literal(path: &[String], value: &Value) -> Result<(), &'static str> {
    let field = path.last().unwrap().as_str();
    let number_in = |value: &Value, min: f64, max: f64| {
        value
            .as_f64()
            .is_some_and(|number| (min..=max).contains(&number))
    };
    let nonnegative = |value: &Value| number_in(value, 0.0, f64::from(f32::MAX));
    if value.is_null() {
        return Ok(());
    }
    let valid = match field {
        "min" | "max" | "radius" | "gap" | "height" => nonnegative(value),
        "terminal_line_height" | "terminal_cell_width" | "terminal_scroll_speed" => {
            number_in(value, -f64::from(f32::MAX), f64::from(f32::MAX))
        }
        "font_size" => number_in(value, 6.0, 72.0),
        "font_weight" | "font_weight_bold" => number_in(value, 100.0, 900.0),
        "terminal_opacity" | "veil" => number_in(value, 0.0, 1.0),
        "padding" | "terminal_padding" => value.as_array().map_or_else(
            || nonnegative(value),
            |values| values.iter().all(nonnegative),
        ),
        _ => true,
    };
    if !valid {
        return Err("number is outside the allowed range");
    }
    let Some(object) = value.as_object() else {
        return Ok(());
    };
    if let Some(px) = object.get("px")
        && !nonnegative(px)
    {
        return Err("px must be finite and nonnegative");
    }
    if let Some(weight) = object.get("weight")
        && !weight
            .as_f64()
            .is_some_and(|weight| (weight as f32).is_finite() && (weight as f32) > 0.0)
    {
        return Err("weight must be finite and positive");
    }
    if let Some(angle) = object.get("angle")
        && !number_in(angle, -f64::from(f32::MAX), f64::from(f32::MAX))
    {
        return Err("angle must be finite");
    }
    if let Some(width) = object.get("width")
        && !nonnegative(width)
    {
        return Err("width must be finite and nonnegative");
    }
    if field == "corners"
        && !object
            .get("radii")
            .and_then(Value::as_array)
            .is_some_and(|radii| radii.len() == 4 && radii.iter().all(nonnegative))
    {
        return Err("corner radii must be four finite nonnegative numbers");
    }
    let allowed: &[&str] = match field {
        "size" | "default_size" if object.len() == 1 => &["px", "weight"],
        "background" if object.contains_key("gradient") => &["gradient", "angle"],
        "background" if object.contains_key("image") => &["image", "fit"],
        "border" => &["width", "color"],
        "focus" if path.len() == 1 => {
            if let Some(border) = object.get("border") {
                validate_literal(&["border".into()], border)?;
            }
            &["border", "background"]
        }
        "focus" => &["width", "color"],
        "corners" => &["radii", "outside"],
        "divider" => &["width", "color", "hover", "active"],
        _ => return Err("invalid object"),
    };
    if object.keys().all(|key| allowed.contains(&key.as_str())) {
        Ok(())
    } else {
        Err("unknown field or incompatible fields")
    }
}

impl Patch {
    fn edit(&self, target: &mut Node) -> Result<(), String> {
        let children = target.children_mut().map(std::mem::take);
        let options = target.options.take();
        let edited = (|| {
            let mut json = serde_json::to_value(&*target).map_err(|error| error.to_string())?;
            // A default size is not a field of the node: `project_options` gives
            // it to a node whose size nobody has changed.
            for (path, value) in self.fields.iter().filter(|(path, _)| path[0] != "default_size") {
                if path.len() > 1 && json.pointer("/content/pane").is_none() {
                    return Err(
                        "content.pane requires an existing pane style on a tab block".into(),
                    );
                }
                if path.len() == 4 && json.pointer("/content/pane/header").is_none() {
                    return Err("content.pane.header requires an existing pane header".into());
                }
                put(&mut json, path, value.clone());
            }
            serde_json::from_value::<Node>(json).map_err(|error| error.to_string())
        })();
        let result = edited.map(|node| *target = node);
        if let (Some(children), Some(slot)) = (children, target.children_mut()) {
            *slot = children;
        }
        target.options = options;
        result
    }

    fn default_size(&self) -> Option<super::Size> {
        self.fields
            .iter()
            .find(|(path, _)| path[0] == "default_size")
            .and_then(|(_, value)| serde_json::from_value(value.clone()).ok())
    }

    fn apply(&self, root: &mut Node) {
        if let Some(target) = root.find_mut(&self.id) {
            let result = self.edit(target);
            debug_assert!(result.is_ok(), "{result:?}");
        }
    }
}

fn put(value: &mut Value, path: &[String], replacement: Value) {
    let (key, parents) = path.split_last().unwrap();
    let mut parent = value;
    for segment in parents {
        parent = parent
            .get_mut(segment)
            .expect("patch parents were validated");
    }
    if replacement.is_null() {
        if let Some(object) = parent.as_object_mut() {
            object.remove(key);
        }
    } else {
        parent[key] = replacement;
    }
}

impl LayoutOption {
    fn set_values(&self) -> (&str, Vec<&str>) {
        match self {
            Self::Switch { default, .. } => {
                (if *default { "on" } else { "off" }, vec!["off", "on"])
            }
            Self::Choice {
                default, choices, ..
            } => (
                default,
                choices.iter().map(|choice| choice.value.as_str()).collect(),
            ),
        }
    }
}

struct Dependency<'a> {
    path: Vec<&'a str>,
    name: &'a str,
    optional: bool,
    float: Option<&'a str>,
}

impl Patch {
    fn hidden(&self) -> Option<bool> {
        self.fields
            .iter()
            .find(|(path, _)| path[0] == "hidden")
            .and_then(|(_, value)| value.as_bool())
    }
}

impl Node {
    pub(crate) fn has_option_sets(&self) -> bool {
        self.option_entries()
            .any(|entry| entry.sets.0.values().any(|patches| !patches.is_empty()))
    }

    fn mod_dependencies(&self) -> Vec<Dependency<'_>> {
        use super::{Content, Header, HeaderContent, Kind};

        fn header_mod(header: &Header) -> Option<&str> {
            match &header.content {
                HeaderContent::Mod { name, .. } => Some(name),
                _ => None,
            }
        }

        fn visit<'a>(
            node: &'a Node,
            path: &mut Vec<&'a str>,
            optional: bool,
            hideable: &BTreeSet<&str>,
            result: &mut Vec<Dependency<'a>>,
        ) {
            path.push(&node.id);
            let optional = optional || node.hidden || hideable.contains(node.id.as_str());
            let header = match &node.kind {
                Kind::Block {
                    content:
                        Content::Context {
                            pane: Some(pane), ..
                        },
                } => pane.header.as_ref(),
                Kind::Stack { header, .. } => header.as_ref(),
                _ => None,
            };
            if let Some(name) = header.and_then(header_mod) {
                result.push(Dependency {
                    path: path.clone(),
                    name,
                    optional: false,
                    float: None,
                });
            }
            if let Some(Content::Mod { name, .. }) = node.content() {
                result.push(Dependency {
                    path: path.clone(),
                    name,
                    optional,
                    float: None,
                });
            }
            for float in &node.floating {
                if let Content::Mod { name, .. } = &float.content {
                    result.push(Dependency {
                        path: path.clone(),
                        name,
                        optional: optional || float.hidden,
                        float: Some(&float.id),
                    });
                }
            }
            for child in node.children() {
                visit(child, path, optional, hideable, result);
            }
            path.pop();
        }

        let hideable = self
            .option_entries()
            .flat_map(|entry| entry.sets.0.values().flatten())
            .filter(|patch| patch.hidden() == Some(true))
            .map(|patch| patch.id.as_str())
            .collect();
        let mut dependencies = Vec::new();
        visit(self, &mut Vec::new(), false, &hideable, &mut dependencies);
        dependencies
    }

    pub(crate) fn required_option_mods(&self) -> impl Iterator<Item = &str> {
        self.mod_dependencies()
            .into_iter()
            .filter(|dep| !dep.optional)
            .map(|dep| dep.name)
    }

    pub(crate) fn project_options(
        &self,
        authored: &Node,
        values: &Value,
        installed: impl Fn(&str) -> bool,
    ) -> Option<Projection> {
        if !self.has_option_sets() {
            return None;
        }
        let dependencies: Vec<_> = authored
            .mod_dependencies()
            .into_iter()
            .filter(|dep| dep.optional && !installed(dep.name))
            .collect();
        let options: Vec<_> = self
            .option_entries()
            .filter(|entry| !entry.sets.0.is_empty())
            .filter_map(|entry| {
                let option = entry.supported.as_ref()?;
                let (default, choices) = option.set_values();
                let selected = match &values[&entry.key] {
                    Value::Bool(true) => "on",
                    Value::Bool(false) => "off",
                    Value::String(value) => value,
                    _ => return None,
                };
                Some((entry, default, choices, selected))
            })
            .collect();
        let patches_for = |index: usize, value: &str| {
            options[index]
                .0
                .sets
                .0
                .get(value)
                .map_or(&[][..], Vec::as_slice)
        };
        let mut availability = Map::new();
        let mut active: Vec<_> = options
            .iter()
            .map(|(_, _, _, selected)| Some(*selected))
            .collect();
        let missing_blocks = dependencies
            .iter()
            .filter(|dep| dep.float.is_none())
            .map(|dep| (dep.path.last().unwrap().to_string(), dep.name.to_owned()))
            .collect();
        let mut suppressed = Vec::new();
        if !dependencies.is_empty() {
            let clicked: BTreeMap<_, _> = self
                .walk()
                .into_iter()
                .map(|node| (node.id.as_str(), node.hidden))
                .collect();
            let visibility = |override_value: Option<(usize, &str)>, active: &[Option<&str>]| {
                let mut hidden = clicked.clone();
                for (index, selected) in active.iter().enumerate() {
                    let selected = override_value
                        .filter(|(other, _)| *other == index)
                        .map(|(_, value)| value)
                        .or(*selected);
                    if let Some(value) = selected {
                        for patch in patches_for(index, value) {
                            if let Some(value) = patch.hidden() {
                                hidden.insert(&patch.id, value);
                            }
                        }
                    }
                }
                hidden
            };
            let floats: BTreeMap<_, _> = self
                .walk()
                .into_iter()
                .flat_map(|node| &node.floating)
                .map(|float| (float.id.as_str(), float.hidden))
                .collect();
            let visible = |dependency: &Dependency<'_>, hidden: &BTreeMap<&str, bool>| {
                if let Some(float) = dependency.float
                    && floats.get(float) != Some(&false)
                {
                    return false;
                }
                dependency
                    .path
                    .iter()
                    .all(|id| hidden.get(id) == Some(&false))
            };
            let requested = active.clone();
            for (index, (entry, default, choices, selected)) in options.iter().enumerate() {
                if !entry
                    .sets
                    .0
                    .values()
                    .flatten()
                    .any(|patch| patch.hidden().is_some())
                {
                    continue;
                }
                let trials: Vec<_> = choices
                    .iter()
                    .map(|value| visibility(Some((index, value)), &requested))
                    .collect();
                let mut blocked = Map::new();
                for (value, trial) in choices.iter().zip(&trials) {
                    let missing: BTreeSet<_> = dependencies
                        .iter()
                        .filter(|dep| visible(dep, trial))
                        .filter(|dep| {
                            trials.iter().any(|other| !visible(dep, other))
                                || patches_for(index, value).iter().any(|patch| {
                                    patch.hidden() == Some(false)
                                        && dep.path.contains(&patch.id.as_str())
                                })
                        })
                        .map(|dep| dep.name)
                        .collect();
                    if !missing.is_empty() {
                        blocked.insert((*value).into(), serde_json::json!(missing));
                    }
                }
                if blocked.contains_key(*selected) {
                    active[index] = std::iter::once(default)
                        .chain(choices)
                        .copied()
                        .find(|value| !blocked.contains_key(*value));
                }
                if !blocked.is_empty() {
                    availability.insert(
                        entry.key.clone(),
                        serde_json::json!({"blocked": blocked, "active": active[index]}),
                    );
                }
            }
            let final_visibility = visibility(None, &active);
            suppressed.extend(
                dependencies
                    .iter()
                    .filter(|dep| visible(dep, &final_visibility))
                    .map(|dep| match dep.float {
                        Some(id) => Suppression::Float(id.to_owned()),
                        None => Suppression::Block(dep.path.last().unwrap().to_string()),
                    }),
            );
        }
        let mut tree = self.clone();
        let mut applied = Vec::new();
        for (index, value) in active.into_iter().enumerate() {
            if let Some(value) = value {
                for patch in patches_for(index, value) {
                    patch.apply(&mut tree);
                    applied.push(patch.clone());
                }
            }
        }
        // After every set: a saved size, or one a set names, wins over a default.
        for patch in &applied {
            let Some(size) = patch.default_size() else { continue };
            let written = authored.walk().into_iter().find(|node| node.id == patch.id).map(|node| node.size);
            if let Some(node) = tree.find_mut(&patch.id)
                && written == Some(node.size)
            {
                node.size = Some(size);
            }
        }
        for item in &suppressed {
            match item {
                Suppression::Block(id) => {
                    if let Some(node) = tree.find_mut(id) {
                        node.hidden = true;
                    }
                }
                Suppression::Float(id) => {
                    if let Some(float) = tree.find_float_mut(id) {
                        float.hidden = true;
                    }
                }
            }
        }
        Some(Projection {
            tree,
            unavailable: Value::Object(availability),
            applied,
            suppressed,
            missing_blocks,
        })
    }
}

impl Projection {
    pub(crate) fn effects_changed(previous: Option<&Self>, next: Option<&Self>) -> bool {
        fn effects(projection: Option<&Projection>) -> (&[Patch], &[Suppression]) {
            projection.map_or((&[], &[]), |p| (&p.applied, &p.suppressed))
        }
        effects(previous) != effects(next)
    }

    pub(crate) fn binds(&self, node: &str, field: &str) -> bool {
        self.applied
            .iter()
            .any(|patch| patch.id == node && patch.fields.iter().any(|(path, _)| path[0] == field))
    }

    pub(crate) fn missing_mod(&self, node: &str) -> Option<&str> {
        self.missing_blocks.get(node).map(String::as_str)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn layout() -> Value {
        json!({
            "id": "root", "type": "row", "children": [
                {"id": "main", "type": "block", "content": {"tab": "active", "pane": {"gap": 1}}},
                {"id": "side", "type": "block", "hidden": true, "content": {"mod": "meter"}}
            ],
            "options": {
                "spacing": {"kind": "choice", "label": "Spacing", "default": "tight",
                    "choices": [{"value": "tight", "label": "Tight"}, {"value": "wide", "label": "Wide"}],
                    "set": {"wide": {"main": {"content": {"pane": {"gap": 6}}}}}},
                "meter": {"kind": "switch", "label": "Meter", "default": false,
                    "set": {"on": {"side": {"hidden": false, "size": {"px": 160}}}}}
            }
        })
    }

    #[test]
    fn a_default_size_yields_to_a_saved_size_and_leaves_it_resizable() {
        let mut raw = layout();
        raw["children"][0]["size"] = json!({"px": 268});
        raw["options"]["spacing"]["set"]["wide"]["main"]["default_size"] = json!({"px": 290});
        let authored: Node = serde_json::from_value(raw).unwrap();
        let size = |chrome: &Node, spacing: &str| {
            let values = chrome.resolve_options(&json!({ "spacing": spacing }));
            let projection = chrome.project_options(&authored, &values, |_| true).unwrap();
            assert!(!projection.binds("main", "size"), "a default must not lock the size");
            projection.tree.walk().into_iter().find(|n| n.id == "main").unwrap().size
        };
        let px = |px| Some(crate::layout::Size::Px { px });
        assert_eq!(size(&authored, "wide"), px(290.0));
        assert_eq!(size(&authored, "tight"), px(268.0));
        let mut saved = authored.clone();
        saved.find_mut("main").unwrap().size = px(320.0);
        assert_eq!(size(&saved, "wide"), px(320.0));
    }

    #[test]
    fn the_shipped_window_is_one_design_and_a_saved_style_changes_nothing() {
        let authored: Node = serde_json::from_str(include_str!("../../defaults/layouts/main.json")).unwrap();
        // A settings.json from when the window had two styles.
        for style in ["card", "flat"] {
            let person: crate::settings::Person = serde_json::from_value(json!({ "layouts": { "main": { "style": style } } })).unwrap();
            let values = authored.resolve_options(&person.layouts["main"]);
            assert_eq!(values, authored.resolve_options(&Value::Null), "{style}");
            assert!(values.get("style").is_none());
            assert_eq!(authored.project_options(&authored, &values, |_| true).unwrap().tree, authored);
        }
        // The person's theme, or the app's default: the layout names none.
        assert!(authored.walk().into_iter().all(|n| n.look.theme.is_none()));
        let node = |id: &str| authored.walk().into_iter().find(|n| n.id == id).unwrap().clone();
        assert!(node("sheet").corners.is_none());
        // Terminal text starts 16 from a pane's edge (15 and the pane's 1px).
        assert_eq!(authored.look.terminal_padding, Some([15.0, 6.0]));
        for id in ["spaces", "sidebar-footer", "sheet-right-margin", "work-bottom"] {
            assert!(authored.walk().into_iter().find(|n| n.id == id).is_none_or(|n| n.hidden), "{id}");
        }
        // One hairline between the sidebar and the panes, and one under the breadcrumb.
        let hairline = Some((1.0, "hairline".to_owned()));
        let line = |n: &crate::layout::Node| n.divider.as_ref().map(|d| (d.width, d.color.clone()));
        assert_eq!(line(&authored), hairline);
        assert_eq!(line(&node("work")), hairline);
        // The same line between split panes and beside the panel.
        assert_eq!(line(&node("sheet")), hairline);
        assert!(matches!(node("main").background, Some(crate::layout::Background::Color(ref color)) if color == "hairline"));
        // 290 with the hairline.
        assert_eq!(node("sidebar").size, Some(crate::layout::Size::Px { px: 289.0 }));
        let main = node("main");
        let Some(crate::layout::Content::Context { pane: Some(pane), .. }) = main.content() else {
            panic!("main shows the tab's panes")
        };
        // The guide's 40, with the pane's own line of 1 over it.
        assert_eq!(pane.header.as_ref().and_then(|h| h.height).zip(pane.border.as_ref().map(|b| b.width)), Some((39.0, 1.0)));
        assert!(pane.focus.is_some(), "the focused pane keeps its line");
    }

    /// Layouts people copied from the shipped one may still set `pane_line`.
    #[test]
    fn a_layout_that_still_sets_pane_line_loads_and_the_key_does_nothing() {
        let mut raw = layout();
        raw["pane_line"] = json!("flat");
        raw["options"]["spacing"]["set"]["wide"]["root"] = json!({"pane_line": "flat", "terminal_padding": [15, 6]});
        let copy: Node = serde_json::from_value(raw).expect("an old copy loads");
        let values = copy.resolve_options(&json!({ "spacing": "wide" }));
        let shown = copy.project_options(&copy, &values, |_| true).unwrap().tree;
        // What is set beside it still applies.
        assert_eq!(shown.look.terminal_padding, Some([15.0, 6.0]));
        assert!(serde_json::to_value(&shown).unwrap().get("pane_line").is_none());
    }

    #[test]
    fn sets_reject_unknown_nodes_and_nonvisual_or_invalid_fields() {
        for (sets, expected) in [
            (json!({"on": {"unknown": {"hidden": true}}}), "unknown node"),
            (
                json!({"on": {"side": {"content": {"mod": "another"}}}}),
                "content.mod",
            ),
            (json!({"on": {"root": {"children": []}}}), "children"),
            (json!({"on": {"side": {"type": "row"}}}), "type"),
            (
                json!({"maybe": {"side": {"hidden": false}}}),
                "unknown value",
            ),
            (json!({"on": {"root": {"theme": "ink"}}}), "field theme"),
            (
                json!({"on": {"root": {"font_size": 0, "background": "accent"}}}),
                "font_size",
            ),
            (json!({"on": {"root": {"gap": -1}}}), "gap"),
            (json!({"on": {"side": {"size": {"px": -60}}}}), "px"),
            (json!({"on": {"side": {"size": {"weight": 0}}}}), "weight"),
            (
                json!({"on": {"side": {"size": {"px": 60, "weight": 2}}}}),
                "size",
            ),
            (
                json!({"on": {"side": {"content": {"pane": {"gap": 4}}}}}),
                "requires an existing pane style",
            ),
            (
                json!({"on": {"main": {"content": {"pane": {"header": {"height": 10}}}}}}),
                "existing pane header",
            ),
        ] {
            let mut source = layout();
            source["options"]["meter"]["set"] = sets;
            let error = serde_json::from_value::<Node>(source)
                .unwrap_err()
                .to_string();
            assert!(
                error.contains("meter") && error.contains(expected),
                "{error}"
            );
        }
    }

    #[test]
    fn selection_masks_clicks_and_missing_mods_only_block_values_that_reveal_them() {
        let authored: Node = serde_json::from_value(layout()).unwrap();
        let mut clicks = authored.clone();
        clicks.find_mut("side").unwrap().size = Some(super::super::Size::Px { px: 80.0 });
        let saved = json!({"spacing":"wide", "meter":true});
        let values = authored.resolve_options(&saved);
        clicks.find_mut("side").unwrap().hidden = false;
        let blocked = clicks
            .project_options(&authored, &values, |name| name != "meter")
            .unwrap();
        assert!(blocked.tree.find("side").unwrap().hidden);
        assert_eq!(
            blocked.unavailable,
            json!({"meter":{"blocked":{"on":["meter"]},"active":"off"}})
        );
        assert!(!clicks.find("side").unwrap().hidden);
        assert_eq!(
            serde_json::to_value(&blocked.tree).unwrap()["children"][0]["content"]["pane"]["gap"],
            6.0
        );

        let shown = clicks
            .project_options(&authored, &values, |_| true)
            .unwrap();
        assert!(!shown.tree.find("side").unwrap().hidden);
        assert_eq!(
            shown.tree.find("side").unwrap().size,
            Some(super::super::Size::Px { px: 160.0 })
        );
        let defaults = authored.resolve_options(&Value::Null);
        let off_missing = clicks
            .project_options(&authored, &defaults, |_| false)
            .unwrap();
        assert!(off_missing.tree.find("side").unwrap().hidden);
        let off = clicks
            .project_options(&authored, &defaults, |_| true)
            .unwrap();
        assert_eq!(off.tree, clicks);
    }

    #[test]
    fn a_default_that_hides_a_missing_mod_blocks_switching_it_off() {
        let mut source = layout();
        source["children"][1]["hidden"] = json!(false);
        source["options"]["meter"]["default"] = json!(true);
        source["options"]["meter"]["set"] = json!({"on": {"side": {"hidden": true}}});
        let authored: Node = serde_json::from_value(source).unwrap();
        let values = authored.resolve_options(&json!({"meter": false}));
        let shown = authored
            .project_options(&authored, &values, |_| false)
            .unwrap();
        assert!(shown.tree.find("side").unwrap().hidden);
        assert_eq!(
            shown.unavailable,
            json!({"meter":{"blocked":{"off":["meter"]},"active":"on"}})
        );
    }

    #[test]
    fn availability_accounts_for_a_later_ancestor_option_and_a_saved_click() {
        let mut source = layout();
        let side = source["children"][1].take();
        source["children"][1] =
            json!({"id": "row", "type": "row", "hidden": true, "children": [side]});
        source["options"]["ancestor"] = json!({
            "kind":"switch","label":"Ancestor","default":false,
            "set":{"on":{"row":{"hidden":false}}}
        });
        let authored: Node = serde_json::from_value(source).unwrap();
        let mut clicked = authored.clone();
        clicked.find_mut("row").unwrap().hidden = false;
        let values = authored.resolve_options(&json!({"meter":true,"ancestor":true}));
        let shown = clicked
            .project_options(&authored, &values, |_| false)
            .unwrap();
        assert!(shown.tree.find("side").unwrap().hidden);
        assert_eq!(
            shown.unavailable["meter"]["blocked"]["on"],
            json!(["meter"])
        );
        assert!(!clicked.find("row").unwrap().hidden);

        let mut reversed = serde_json::to_value(&authored).unwrap();
        let options = reversed["options"].as_object_mut().unwrap();
        let meter = options.shift_remove("meter").unwrap();
        options.insert("meter".into(), meter);
        let reversed: Node = serde_json::from_value(reversed).unwrap();
        let mut reversed_clicks = reversed.clone();
        reversed_clicks.find_mut("row").unwrap().hidden = false;
        let again = reversed_clicks
            .project_options(&reversed, &values, |_| false)
            .unwrap();
        assert_eq!(again.unavailable, shown.unavailable);
        assert!(again.tree.find("side").unwrap().hidden);
    }

    #[test]
    fn pane_corners_follow_the_selected_value() {
        let mut source = layout();
        source["options"]["spacing"]["set"]["wide"]["main"]["content"]["pane"]["corners"] =
            json!({"radii":[11,8,0,4.25],"outside":"chrome"});
        let authored: Node = serde_json::from_value(source.clone()).unwrap();
        let values = authored.resolve_options(&json!({"spacing":"wide"}));
        let shown = authored
            .project_options(&authored, &values, |_| true)
            .unwrap();
        let rounded = serde_json::to_value(&shown.tree).unwrap();
        assert_eq!(
            rounded["children"][0]["content"]["pane"]["corners"]["radii"],
            json!([11.0, 8.0, 0.0, 4.25])
        );
        let default = authored.resolve_options(&Value::Null);
        let off = authored
            .project_options(&authored, &default, |_| true)
            .unwrap();
        assert_eq!(off.tree, authored);
        source["options"]["spacing"]["set"]["wide"]["main"]["content"]["pane"]["corners"]["radii"]
            [2] = json!(-1);
        assert!(
            serde_json::from_value::<Node>(source)
                .unwrap_err()
                .to_string()
                .contains("corner")
        );
    }

    #[test]
    fn headers_remain_required_even_when_an_option_can_hide_their_owner() {
        let mut source = layout();
        source["children"][0]["hidden"] = json!(true);
        source["children"][0]["content"]["pane"]["header"] =
            json!({"content":{"mod":"pane-header"}});
        let authored: Node = serde_json::from_value(source).unwrap();
        assert_eq!(
            authored.required_option_mods().collect::<Vec<_>>(),
            vec!["pane-header"]
        );
    }

    #[test]
    fn explicit_off_supersedes_a_saved_show_click() {
        let mut source = layout();
        source["options"]["meter"]["set"]["off"] = json!({"side":{"hidden":true}});
        let authored: Node = serde_json::from_value(source).unwrap();
        let mut clicked = authored.clone();
        clicked.find_mut("side").unwrap().hidden = false;
        let shown = clicked
            .project_options(&authored, &authored.resolve_options(&Value::Null), |_| true)
            .unwrap();
        assert!(shown.tree.find("side").unwrap().hidden);
        assert!(shown.binds("side", "hidden"));
        assert!(!clicked.find("side").unwrap().hidden);
    }
}

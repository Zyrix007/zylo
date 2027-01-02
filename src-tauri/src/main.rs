//! Zylo Eye — Tauri v2 Entry Point
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    zylo_eye_lib::run();
}
#!/usr/bin/env python3
"""
Generate Android adaptive launcher icons and splash assets for Zylo Eye.
Uses the Zylo Eye SVG source to create foreground layers at multiple densities.
"""

import cairosvg
import os
from pathlib import Path

# Source SVG
SOURCE_SVG = Path(__file__).parent / "zylo-eye-source.svg"

# Output directories
ANDROID_RES = Path(__file__).parent.parent / "gen/android/app/src/main/res"
MIPMAP_DIRS = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

# Splash screen densities (for launch screen)
SPLASH_DIRS = {
    "mdpi": (320, 480),
    "hdpi": (480, 800),
    "xhdpi": (720, 1280),
    "xxhdpi": (1080, 1920),
    "xxxhdpi": (1440, 2560),
}

# Colors
OBSIDIAN = "#060709"
TUNGSTEN_GOLD = "#e5a94c"


def generate_foreground_pngs():
    """Generate foreground PNGs for adaptive icon at all densities."""
    print("Generating adaptive icon foreground layers...")
    
    for dpi, size in MIPMAP_DIRS.items():
        out_dir = ANDROID_RES / f"mipmap-{dpi}"
        out_dir.mkdir(parents=True, exist_ok=True)
        
        # Foreground should be 108x108dp with 66x66dp safe zone (61% of 108)
        # We render at the target density size
        out_path = out_dir / "ic_launcher_foreground.png"
        
        # Render SVG to PNG at the target size
        cairosvg.svg2png(
            url=str(SOURCE_SVG),
            write_to=str(out_path),
            output_width=size,
            output_height=size,
        )
        print(f"  Created {out_path} ({size}x{size})")


def generate_adaptive_icon_xml():
    """Generate ic_launcher.xml for adaptive icon."""
    print("Generating adaptive icon XML...")
    
    anydpi_dir = ANDROID_RES / "mipmap-anydpi-v26"
    anydpi_dir.mkdir(parents=True, exist_ok=True)
    
    xml_content = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/zylo_obsidian" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
'''
    out_path = anydpi_dir / "ic_launcher.xml"
    out_path.write_text(xml_content)
    print(f"  Created {out_path}")


def generate_colors_xml():
    """Generate colors.xml with Zylo brand colors."""
    print("Generating colors.xml...")
    
    values_dir = ANDROID_RES / "values"
    values_dir.mkdir(parents=True, exist_ok=True)
    
    xml_content = f'''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="zylo_obsidian">{OBSIDIAN}</color>
    <color name="zylo_tungsten_gold">{TUNGSTEN_GOLD}</color>
    <color name="zylo_cyan">#3ae6ff</color>
    <color name="zylo_bone">#f2efe9</color>
</resources>
'''
    out_path = values_dir / "colors.xml"
    out_path.write_text(xml_content)
    print(f"  Created {out_path}")


def generate_splash_assets():
    """Generate splash screen assets (#060709 background with centered logo)."""
    print("Generating splash screen assets...")
    
    # Create a splash SVG with centered logo on obsidian background
    splash_svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920">
  <rect width="1080" height="1920" fill="{OBSIDIAN}"/>
  <!-- Centered Zylo Eye logo -->
  <g transform="translate(540, 800) scale(4)">
    <path d="M16 54 Q54 14 92 54 Q54 94 16 54 Z" fill="none" stroke="#f2efe9" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="54" cy="54" r="18" fill="{TUNGSTEN_GOLD}"/>
    <circle cx="54" cy="54" r="24" fill="none" stroke="#3ae6ff" stroke-width="1.5" stroke-dasharray="30 70" stroke-linecap="round"/>
  </g>
</svg>'''
    
    splash_svg_path = Path(__file__).parent / "zylo-splash-source.svg"
    splash_svg_path.write_text(splash_svg)
    
    for dpi, (width, height) in SPLASH_DIRS.items():
        out_dir = ANDROID_RES / f"drawable-{dpi}"
        out_dir.mkdir(parents=True, exist_ok=True)
        
        out_path = out_dir / "splash.png"
        
        cairosvg.svg2png(
            url=str(splash_svg_path),
            write_to=str(out_path),
            output_width=width,
            output_height=height,
        )
        print(f"  Created {out_path} ({width}x{height})")
    
    # Also create a generic drawable splash for any density
    generic_dir = ANDROID_RES / "drawable"
    generic_dir.mkdir(parents=True, exist_ok=True)
    out_path = generic_dir / "splash.png"
    cairosvg.svg2png(
        url=str(splash_svg_path),
        write_to=str(out_path),
        output_width=1080,
        output_height=1920,
    )
    print(f"  Created {out_path} (1080x1920)")


def generate_round_icon_xml():
    """Generate round icon XML (same as adaptive for now)."""
    print("Generating round icon XML...")
    
    anydpi_dir = ANDROID_RES / "mipmap-anydpi-v26"
    anydpi_dir.mkdir(parents=True, exist_ok=True)
    
    xml_content = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/zylo_obsidian" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
'''
    out_path = anydpi_dir / "ic_launcher_round.xml"
    out_path.write_text(xml_content)
    print(f"  Created {out_path}")


def main():
    print("=== Zylo Eye Android Asset Generation ===")
    print(f"Source: {SOURCE_SVG}")
    print(f"Target: {ANDROID_RES}")
    print()
    
    generate_foreground_pngs()
    generate_adaptive_icon_xml()
    generate_round_icon_xml()
    generate_colors_xml()
    generate_splash_assets()
    
    print()
    print("=== Generation Complete ===")


if __name__ == "__main__":
    main()
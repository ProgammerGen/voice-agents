# Development commit 0
from PIL import Image
import os
from pathlib import Path

def create_ico_files():
    # Get the assets directory
    assets_dir = Path(__file__).parent.parent / 'assets'
    source_image = assets_dir / 'tray-icon.png'
    
    if not source_image.exists():
        print(f"Error: Source image not found at {source_image}")
        return
        
    try:
        # Open the source image
        img = Image.open(source_image)
        
        # Define required sizes
        sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
        
        # Create resized versions
        icons = []
        for size in sizes:
            resized_img = img.resize(size, Image.Resampling.LANCZOS)
            icons.append(resized_img)
            
        # Save the icons
        icon_paths = {
            'icon.ico': 'Application icon',
            'installer.ico': 'Installer icon',
            'uninstaller.ico': 'Uninstaller icon'
        }
        
        for icon_name, description in icon_paths.items():
            output_path = assets_dir / icon_name
            # Save all sizes as one ICO file
            icons[0].save(
                output_path,
                format='ICO',
                sizes=[(i.width, i.height) for i in icons],
                append_images=icons[1:]
            )
            print(f"Created {description} at: {output_path}")
            
    except Exception as e:
        print(f"Error creating icons: {e}")
        raise

if __name__ == "__main__":
    print("Creating icons from tray-icon.png...")
    create_ico_files()
    print("Icon creation complete!") 
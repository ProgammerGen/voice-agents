{
  "targets": [
    {
      "target_name": "native_paste",
      "conditions": [
        ['OS=="win"', {
          "sources": [ "native/windows_paste.cc" ],
          "include_dirs": [
            "<!@(node -p \"require('node-addon-api').include\")"
          ],
          "dependencies": [
            "<!(node -p \"require('node-addon-api').gyp\")"
          ],
          "defines": [ "NAPI_DISABLE_CPP_EXCEPTIONS" ]
        }]
      ]
    }
  ]
} 
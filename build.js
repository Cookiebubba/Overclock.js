import {buildGame} from './engine/tools.js'

const {manifest,totalBytes}=buildGame()
console.log('Static game in dist/  '+Object.keys(manifest.files).length+' files, '+totalBytes+' bytes')

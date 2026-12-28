// Works out what stands in a square of a landscape, beside the page and beside
// the world (landscape.js).
import {answerSquares} from './squares.js'
import {landscapeSquares} from './landscape.js'

answerSquares(self,({range,settings})=>landscapeSquares(range,settings))

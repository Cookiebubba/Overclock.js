// The module a Worker is started with to run liquids off the main thread
// (liquid-thread.js).
import {liquidThreadHost} from './liquid-thread.js'

liquidThreadHost(self)

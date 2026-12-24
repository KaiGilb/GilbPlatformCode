// Holds the picture of a ShowList beside the names and changes it with them.
import { enhanceShowList } from '@kaigilb/gilbwebsitecode-react-show-list/enhance'

document.querySelectorAll<HTMLElement>('[data-enhance="show-list"]').forEach((el) => enhanceShowList(el))

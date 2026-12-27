package io.sunho.SDStudio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ImageClipboardTest {
  @get:Rule val documents = TemporaryFolder()

  @Test fun onlyRelativeFilesInAppStorageCanBeShared() {
    documents.newFolder(".SDStudio", "outs")
    val image = documents.newFile(".SDStudio/outs/테스트.png")
    val outside = documents.newFile("other.png")
    assertEquals(image.canonicalFile, clipboardSource(documents.root, "outs/테스트.png"))
    for (path in listOf("../other.png", outside.absolutePath, image.toURI().toString(), "outs")) {
      assertThrows(IllegalArgumentException::class.java) { clipboardSource(documents.root, path) }
    }
  }
}
